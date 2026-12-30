// SPDX-License-Identifier: GPL-3.0-only
// Standalone EXE update: signed manifest, fixed repository, verified staging,
// native-only replacement. No book-source or renderer-provided paths/URLs.
use ed25519_dalek::{Signature,VerifyingKey};
use sha2::{Digest,Sha256};
use serde_json::{json,Value};
use std::{fs::{self,File,OpenOptions},io::{Read,Write},path::{Path,PathBuf},time::Duration};

const REPO:&str="https://github.com/zeng865170091/ZRead";
const MAX_EXE:u64=100*1024*1024;
const MAX_MANIFEST:usize=16*1024;
const CURRENT:&str=env!("CARGO_PKG_VERSION");
#[derive(Debug,Clone)]
struct Manifest{version:String,sha256:String,size:u64,url:String,signature:String}
fn version_tuple(value:&str)->Result<(u32,u32,u32),String>{
    let parts:Vec<_>=value.split('.').collect();
    if parts.len()!=3{return Err("不支持的更新版本格式".into())}
    let values:Vec<u32>=parts.iter().map(|s|s.parse::<u32>().map_err(|_|"版本号无效".to_owned())).collect::<Result<_,_>>()?;
    let (a,b,c)=(values[0],values[1],values[2]);
    if format!("{a}.{b}.{c}")!=value{return Err("更新版本不是标准数字版本".into())}
    Ok((a,b,c))
}
fn canonical(m:&Manifest)->String{
    format!("ZRead-update-v1\n{}\n{}\n{}\n{}\n",m.version,m.size,m.sha256,m.url)
}
fn lower_hex(value:&str,len:usize)->bool{
    value.len()==len&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
}
fn key_fingerprint(key:&VerifyingKey)->String{ hex::encode(Sha256::digest(key.as_bytes())) }
fn key_from_hex(value:&str)->Result<VerifyingKey,String>{
    if !lower_hex(value,64){return Err("更新公钥格式错误".into())}
    let raw:[u8;32]=hex::decode(value).map_err(|e|e.to_string())?.try_into().map_err(|_|"更新公钥长度错误")?;
    VerifyingKey::from_bytes(&raw).map_err(|_|"更新公钥无效".into())
}
fn configured_key()->Result<Option<VerifyingKey>,String>{
    match option_env!("ZREAD_UPDATE_PUBLIC_KEY").map(str::trim).filter(|s|!s.is_empty()){
        Some(value)=>key_from_hex(value).map(Some),None=>Ok(None)
    }
}
fn parse_manifest(bytes:&[u8],key:&VerifyingKey)->Result<Manifest,String>{
    if bytes.len()>MAX_MANIFEST{return Err("更新清单超长".into())}
    let v:Value=serde_json::from_slice(bytes).map_err(|_|"更新清单 JSON 无效")?;
    let obj=v.as_object().ok_or("更新清单格式错误")?;
    if obj.len()!=6||v["format"]!="zread-update-v1"||obj.keys().any(|k|!matches!(k.as_str(),"format"|"version"|"sha256"|"size"|"url"|"signature")){
        return Err("更新清单字段无效".into())
    }
    let m=Manifest{
        version:v["version"].as_str().ok_or("版本缺失")?.to_owned(),sha256:v["sha256"].as_str().ok_or("摘要缺失")?.to_owned(),
        size:v["size"].as_u64().ok_or("更新大小无效")?,url:v["url"].as_str().ok_or("更新地址缺失")?.to_owned(),
        signature:v["signature"].as_str().ok_or("签名缺失")?.to_owned(),
    };
    version_tuple(&m.version)?;
    let expected=format!("{REPO}/releases/download/v{}/zread.exe",m.version);
    if m.url!=expected||m.size==0||m.size>MAX_EXE||!lower_hex(&m.sha256,64)||!lower_hex(&m.signature,128){
        return Err("更新目标、大小或摘要格式不符合固定发布规则".into())
    }
    let signature=Signature::from_slice(&hex::decode(&m.signature).map_err(|e|e.to_string())?).map_err(|_|"更新签名格式错误")?;
    key.verify_strict(canonical(&m).as_bytes(),&signature).map_err(|_|"更新签名验证失败，拒绝下载")?;
    Ok(m)
}
fn redirect_allowed(url:&url::Url)->bool{
    url.scheme()=="https"&&url.port().is_none()&&url.username().is_empty()&&url.password().is_none()
        && matches!(url.host_str(),Some("github.com"|"release-assets.githubusercontent.com"|"objects.githubusercontent.com"))
}
fn client()->Result<reqwest::Client,String>{
    reqwest::Client::builder().timeout(Duration::from_secs(120)).connect_timeout(Duration::from_secs(8)).no_proxy()
        .user_agent(format!("ZRead/{CURRENT} updater"))
        .redirect(reqwest::redirect::Policy::custom(|attempt|{
            if attempt.previous().len()>=5||!redirect_allowed(attempt.url()){attempt.error("untrusted update redirect")}else{attempt.follow()}
        })).build().map_err(|e|e.to_string())
}
async fn fetch_manifest(key:&VerifyingKey)->Result<Option<(Manifest,Vec<u8>)>,String>{
    let url=format!("{REPO}/releases/latest/download/zread-update.json");
    let mut response=client()?.get(url).send().await.map_err(|e|e.to_string())?;
    if response.status()==reqwest::StatusCode::NOT_FOUND{return Ok(None)}
    if !response.status().is_success(){return Err(format!("更新清单 HTTP {}",response.status()))}
    let mut bytes=Vec::new();
    while let Some(chunk)=response.chunk().await.map_err(|e|e.to_string())?{
        if bytes.len()+chunk.len()>MAX_MANIFEST{return Err("更新清单超长".into())}
        bytes.extend_from_slice(&chunk);
    }
    let manifest=parse_manifest(&bytes,key)?;
    Ok(Some((manifest,bytes)))
}
#[tauri::command]
pub async fn check_update()->Result<Value,String>{
    if !cfg!(windows){return Ok(json!({"status":"disabled","message":"在线免安装更新仅支持 Windows"}))}
    let Some(key)=configured_key()? else{return Ok(json!({"status":"disabled","message":"此程序未配置正式更新签名公钥，在线更新尚未启用"}))};
    let fingerprint=key_fingerprint(&key);
    let Some((m,_))=fetch_manifest(&key).await? else{return Ok(json!({"status":"unavailable","message":"仓库尚无签名正式版","keyFingerprint":fingerprint}))};
    if version_tuple(&m.version)?<=version_tuple(CURRENT)?{
        return Ok(json!({"status":"current","version":CURRENT,"message":"当前版本不低于最新签名发布","keyFingerprint":fingerprint}))
    }
    Ok(json!({"status":"available","version":m.version,"sha256":m.sha256,"size":m.size,"message":"发现经过签名验证的新版本","keyFingerprint":fingerprint}))
}
fn verify_reader(mut reader:impl Read,m:&Manifest)->Result<(),String>{
    let mut sha=Sha256::new();let mut total=0u64;let mut buffer=[0u8;65536];
    loop{
        let n=reader.read(&mut buffer).map_err(|e|e.to_string())?;
        if n==0{break}
        total+=n as u64;if total>m.size{return Err("更新文件大小异常".into())}
        sha.update(&buffer[..n]);
    }
    if total!=m.size||hex::encode(sha.finalize())!=m.sha256{return Err("更新文件 SHA256/大小校验失败".into())}
    Ok(())
}
fn regular_file(path:&Path)->Result<(),String>{
    let meta=fs::symlink_metadata(path).map_err(|e|e.to_string())?;
    if !meta.file_type().is_file()||meta.file_type().is_symlink(){return Err("更新目标并非普通文件".into())}
    Ok(())
}
fn stage_folder(parent:&Path,pid:u32)->Result<PathBuf,String>{
    let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e|e.to_string())?.as_nanos();
    let path=parent.join(format!(".zread-update-{pid}-{now}"));
    fs::create_dir(&path).map_err(|e|format!("无法创建更新目录：{e}"))?;
    Ok(path)
}
async fn download_verified(m:&Manifest,path:&Path)->Result<(),String>{
    let mut response=client()?.get(&m.url).send().await.map_err(|e|e.to_string())?;
    if !response.status().is_success(){return Err(format!("更新文件 HTTP {}",response.status()))}
    if response.content_length().is_some_and(|n|n!=m.size){return Err("更新响应大小与签名不一致".into())}
    let mut file=OpenOptions::new().write(true).create_new(true).open(path).map_err(|e|e.to_string())?;
    let mut sha=Sha256::new();let mut total=0u64;
    while let Some(chunk)=response.chunk().await.map_err(|e|e.to_string())?{
        total+=chunk.len() as u64;
        if total>m.size{return Err("更新文件超过签名大小".into())}
        sha.update(&chunk);file.write_all(&chunk).map_err(|e|e.to_string())?;
    }
    if total!=m.size||hex::encode(sha.finalize())!=m.sha256{return Err("更新文件 SHA256/大小校验失败".into())}
    file.sync_all().map_err(|e|e.to_string())
}
/// Only the application's own fixed executable location is ever replaced.
#[cfg(windows)]
#[tauri::command]
pub async fn apply_update(app:tauri::AppHandle,expected_version:String,expected_sha256:String)->Result<(),String>{
    use std::os::windows::fs::OpenOptionsExt;
    let key=configured_key()?.ok_or("此程序未配置更新公钥")?;
    let (m,bytes)=fetch_manifest(&key).await?.ok_or("没有签名更新发布")?;
    if m.version!=expected_version||m.sha256!=expected_sha256||version_tuple(&m.version)?<=version_tuple(CURRENT)?{
        return Err("最新签名版本已经改变，请重新检查更新".into())
    }
    let exe=std::env::current_exe().map_err(|e|e.to_string())?;
    regular_file(&exe)?;
    let exe=exe.canonicalize().map_err(|e|e.to_string())?;
    if !exe.file_name().and_then(|x|x.to_str()).is_some_and(|x|x.eq_ignore_ascii_case("zread.exe")){return Err("请将免安装程序命名为 zread.exe 后更新".into())}
    let parent=exe.parent().ok_or("找不到程序目录")?;
    let pid=std::process::id();
    let stage=stage_folder(parent,pid)?;
    let candidate=stage.join("zread.exe");
    let manifest_path=stage.join("manifest.json");
    let launch_result:Result<(),String>=async{
        download_verified(&m,&candidate).await?;
        let mut mf=OpenOptions::new().write(true).create_new(true).open(&manifest_path).map_err(|e|e.to_string())?;
        mf.write_all(&bytes).and_then(|_|mf.sync_all()).map_err(|e|e.to_string())?;drop(mf);
        // Keep a read/share-read-only handle during CreateProcess to prevent
        // replacement or modification of the verified helper before it launches.
        let mut guard=OpenOptions::new().read(true).share_mode(1).open(&candidate).map_err(|e|e.to_string())?;
        verify_reader(&mut guard,&m)?;
        std::process::Command::new(&candidate).arg("--zread-apply-update").arg(pid.to_string()).current_dir(&stage).spawn().map_err(|e|format!("无法启动已验签更新器：{e}"))?;
        Ok(())
    }.await;
    if let Err(e)=launch_result{
        // Only the two files in our freshly created staging directory can
        // be removed. The running old EXE and any previous backups are untouched.
        let _=fs::remove_file(&candidate);let _=fs::remove_file(&manifest_path);let _=fs::remove_dir(&stage);
        return Err(e)
    }
    app.exit(0);Ok(())
}
#[cfg(not(windows))]
#[tauri::command]
pub async fn apply_update(_app:tauri::AppHandle,_expected_version:String,_expected_sha256:String)->Result<(),String>{
    Err("免安装更新仅支持 Windows".into())
}
fn replace_with_rollback(target:&Path,replacement:&Path,previous:&Path,failed:&Path,launch:impl FnOnce(&Path)->Result<(),String>)->Result<(),String>{
    regular_file(target)?;regular_file(replacement)?;
    if previous.exists()||failed.exists(){return Err("更新备份位置已占用".into())}
    fs::rename(target,previous).map_err(|e|format!("无法保留旧程序：{e}"))?;
    if let Err(e)=fs::rename(replacement,target){
        fs::rename(previous,target).map_err(|rollback|format!("替换和回滚均失败，请从 {} 恢复：{rollback}",previous.display()))?;
        return Err(format!("替换失败，旧程序已恢复：{e}"));
    }
    if let Err(e)=launch(target){
        fs::rename(target,failed).and_then(|_|fs::rename(previous,target)).map_err(|rollback|format!("启动和回滚失败，请从 {} 恢复：{rollback}",previous.display()))?;
        return Err(format!("新版启动失败，旧程序已恢复：{e}"));
    }
    Ok(())
}
#[cfg(windows)]
fn wait_for_parent(pid:u32)->Result<(),String>{
    use std::ffi::c_void;
    #[link(name="kernel32")]
    extern "system"{
        fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut c_void;
        fn WaitForSingleObject(handle:*mut c_void,milliseconds:u32)->u32;
        fn CloseHandle(handle:*mut c_void)->i32;
        fn GetLastError()->u32;
    }
    unsafe{
        let handle=OpenProcess(0x00100000,0,pid);
        if handle.is_null(){return if GetLastError()==87{Ok(())}else{Err("无法确认原程序已退出".into())}}
        let result=WaitForSingleObject(handle,60000);CloseHandle(handle);
        if result==0{Ok(())}else{Err("旧程序未退出，已取消替换".into())}
    }
}
#[cfg(windows)]
fn helper(pid:u32)->Result<(),String>{
    let current=std::env::current_exe().map_err(|e|e.to_string())?;
    regular_file(&current)?;
    let current=current.canonicalize().map_err(|e|e.to_string())?;
    if current.file_name().and_then(|x|x.to_str())!=Some("zread.exe"){return Err("更新器文件名不符合预期".into())}
    let stage=current.parent().ok_or("更新目录无效")?;
    let expected=format!(".zread-update-{pid}-");
    if !stage.file_name().and_then(|x|x.to_str()).is_some_and(|name|name.strip_prefix(&expected).is_some_and(|last|!last.is_empty()&&last.bytes().all(|b|b.is_ascii_digit()))){return Err("更新目录不属于原程序".into())}
    let parent=stage.parent().ok_or("程序目录无效")?;
    let target=parent.join("zread.exe");
    regular_file(&target)?;
    let key=configured_key()?.ok_or("更新器未配置公钥")?;
    let manifest_path=stage.join("manifest.json");regular_file(&manifest_path)?;
    if fs::metadata(&manifest_path).map_err(|e|e.to_string())?.len()>MAX_MANIFEST as u64{return Err("更新清单过长".into())}
    let m=parse_manifest(&fs::read(&manifest_path).map_err(|e|e.to_string())?,&key)?;
    if m.version!=CURRENT{return Err("更新器版本与签名不一致".into())}
    verify_reader(File::open(&current).map_err(|e|e.to_string())?,&m)?;
    wait_for_parent(pid)?;
    let replacement=stage.join("replacement.exe");
    let mut output=OpenOptions::new().write(true).create_new(true).open(&replacement).map_err(|e|e.to_string())?;
    std::io::copy(&mut File::open(&current).map_err(|e|e.to_string())?,&mut output).map_err(|e|e.to_string())?;
    output.sync_all().map_err(|e|e.to_string())?;drop(output);
    verify_reader(File::open(&replacement).map_err(|e|e.to_string())?,&m)?;
    replace_with_rollback(&target,&replacement,&stage.join("previous.exe"),&stage.join("failed.exe"),
        |target|std::process::Command::new(target).current_dir(parent).spawn().map(|_|()).map_err(|e|e.to_string()))
}
#[cfg(windows)]
pub fn handle_update_args()->Option<i32>{
    let args:Vec<String>=std::env::args().collect();
    if args.get(1).map(String::as_str)!=Some("--zread-apply-update"){return None}
    let result=if args.len()==3{args[2].parse::<u32>().map_err(|_|"旧进程标识无效".to_owned()).and_then(helper)}else{Err("更新器参数无效".into())};
    match result{
        Ok(())=>Some(0),
        Err(error)=>{
            #[link(name="user32")]
            extern "system"{fn MessageBoxW(window:*mut std::ffi::c_void,text:*const u16,caption:*const u16,flags:u32)->i32;}
            let text:Vec<u16>=format!("ZRead 更新未完成。{}\n请检查原目录或更新文件夹中的 previous.exe。",error).encode_utf16().chain(Some(0)).collect();
            let caption:Vec<u16>="ZRead 更新".encode_utf16().chain(Some(0)).collect();
            unsafe{MessageBoxW(std::ptr::null_mut(),text.as_ptr(),caption.as_ptr(),0x10);}
            Some(1)
        }
    }
}
#[cfg(not(windows))]
pub fn handle_update_args()->Option<i32>{None}

#[cfg(test)]
mod tests{
    use super::*;
    use ed25519_dalek::{Signer,SigningKey};
    fn signed(body:&[u8])->(Value,VerifyingKey){
        // Test-only deterministic key; never used by production.
        let key=SigningKey::from_bytes(&[7;32]);
        let mut m=Manifest{version:"9.8.7".into(),size:body.len() as u64,sha256:hex::encode(Sha256::digest(body)),url:format!("{REPO}/releases/download/v9.8.7/zread.exe"),signature:String::new()};
        m.signature=hex::encode(key.sign(canonical(&m).as_bytes()).to_bytes());
        (json!({"format":"zread-update-v1","version":m.version,"size":m.size,"sha256":m.sha256,"url":m.url,"signature":m.signature}),key.verifying_key())
    }
    #[test] fn verifies_signature_hash_size_and_fixed_release(){
        let body=b"synthetic never executable";
        let (mut manifest,key)=signed(body);
        let m=parse_manifest(manifest.to_string().as_bytes(),&key).unwrap();
        verify_reader(&body[..],&m).unwrap();
        assert!(verify_reader(&b"tampered"[..],&m).is_err());
        manifest["size"]=json!(100);
        assert!(parse_manifest(manifest.to_string().as_bytes(),&key).is_err());
        let (mut manifest,key)=signed(body);manifest["url"]=json!("https://example.com/zread.exe");
        assert!(parse_manifest(manifest.to_string().as_bytes(),&key).is_err());
        assert!(version_tuple("1.2.3").unwrap()<version_tuple("1.10.0").unwrap());
        assert!(version_tuple("01.2.3").is_err());
        assert_eq!(key_fingerprint(&key).len(),64);
        assert!(!redirect_allowed(&url::Url::parse("https://evil.example/release").unwrap()));
    }
    #[test] fn successfully_replaces_and_keeps_previous_fixture(){
        let dir=stage_folder(&std::env::temp_dir(),std::process::id()).unwrap();
        let target=dir.join("zread.exe");let replacement=dir.join("replacement.exe");
        let previous=dir.join("previous.exe");let failed=dir.join("failed.exe");
        fs::write(&target,b"old fixture").unwrap();fs::write(&replacement,b"new fixture").unwrap();
        replace_with_rollback(&target,&replacement,&previous,&failed,|_|Ok(())).unwrap();
        assert_eq!(fs::read(&target).unwrap(),b"new fixture");
        assert_eq!(fs::read(&previous).unwrap(),b"old fixture");
        assert!(!failed.exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn failed_launch_rolls_back_prior_exe(){
        let dir=stage_folder(&std::env::temp_dir(),std::process::id()).unwrap();
        let target=dir.join("zread.exe");let replacement=dir.join("replacement.exe");
        let previous=dir.join("previous.exe");let failed=dir.join("failed.exe");
        fs::write(&target,b"old").unwrap();fs::write(&replacement,b"new").unwrap();
        assert!(replace_with_rollback(&target,&replacement,&previous,&failed,|_|Err("fixture".into())).is_err());
        assert_eq!(fs::read(&target).unwrap(),b"old");assert_eq!(fs::read(&failed).unwrap(),b"new");
        fs::remove_dir_all(dir).unwrap();
    }
}
