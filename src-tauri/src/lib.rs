mod fonts;
use std::{net::{IpAddr, Ipv4Addr, SocketAddr}, time::Duration};
use tauri::Manager;
use rusqlite::{params, Connection, OptionalExtension};
use url::Url;
pub mod updater;

const MAX_STATE: usize = 192 * 1024 * 1024;
const MAX_HTML: usize = 2 * 1024 * 1024;
const MAX_REQUEST_BODY: usize = 64 * 1024;
const MAX_READING_ROWS: i64 = 10000;
fn initialize_database(conn: &Connection) -> Result<(),String> {
    conn.execute_batch("
        CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS chapter_body (cache_key TEXT PRIMARY KEY, body TEXT NOT NULL, encoded_bytes INTEGER NOT NULL CHECK(encoded_bytes>=0));
        CREATE TABLE IF NOT EXISTS app_reading (book_id TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS app_reading_active (id INTEGER PRIMARY KEY CHECK(id=1), book_id TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS app_state_overlay_update AFTER UPDATE ON app_state BEGIN
            DELETE FROM app_reading; DELETE FROM app_reading_active;
        END;
        CREATE TRIGGER IF NOT EXISTS app_state_overlay_insert AFTER INSERT ON app_state BEGIN
            DELETE FROM app_reading; DELETE FROM app_reading_active;
        END;
    ").map_err(|e|e.to_string())?;
    Ok(())
}
fn database(app: &tauri::AppHandle) -> Result<Connection, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    let conn = Connection::open(path.join("zread.sqlite3")).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(3)).map_err(|e| e.to_string())?;
    initialize_database(&conn)?;
    Ok(conn)
}
fn validate_reading(value:&serde_json::Value)->Result<&str,String>{
    let obj=value.as_object().ok_or("进度格式无效")?;
    if obj.keys().any(|k| !matches!(k.as_str(),"bookId"|"position"|"lastReadAt")){return Err("进度包含未知字段".into());}
    let book_id=value["bookId"].as_str().filter(|x|!x.is_empty()&&x.len()<=128).ok_or("书籍标识无效")?;
    let pos=value["position"].as_object().ok_or("阅读位置无效")?;
    if pos.keys().any(|k|!matches!(k.as_str(),"chapterId"|"ratio"|"anchor"|"offset")){return Err("阅读位置包含未知字段".into());}
    if value["position"]["chapterId"].as_str().filter(|x|!x.is_empty()&&x.len()<=16384).is_none(){return Err("章节标识无效".into());}
    if !value["position"]["ratio"].as_f64().is_some_and(|x|x.is_finite()&&(0.0..=1.0).contains(&x)){return Err("阅读比例无效".into());}
    if let Some(anchor)=pos.get("anchor"){
        match anchor.as_str(){
            Some("section")=>{},
            Some("text")=>{if !value["position"]["offset"].as_u64().is_some_and(|x|x<=2_097_152){return Err("文字锚点偏移无效".into());}},
            _=>return Err("阅读锚点无效".into())
        }
    }
    if let Some(last)=obj.get("lastReadAt"){if !last.as_u64().is_some_and(|x|x<=9_007_199_254_740_991){return Err("阅读时间无效".into());}}
    Ok(book_id)
}
fn save_reading(conn:&mut Connection,value:serde_json::Value)->Result<(),String>{
    let book_id=validate_reading(&value)?;
    let tx=conn.transaction().map_err(|e|e.to_string())?;
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM app_state WHERE id=1)",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    if !exists{return Ok(());} // A snapshot must be saved before its overlay.
    let count:i64=tx.query_row("SELECT count(*) FROM app_reading",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    if count>=MAX_READING_ROWS{
        let old:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM app_reading WHERE book_id=?1)",params![book_id],|row|row.get(0)).map_err(|e|e.to_string())?;
        if !old{return Err("阅读进度记录数量超过上限，请完整保存一次".into());}
    }
    tx.execute("INSERT INTO app_reading(book_id,value) VALUES(?1,?2) ON CONFLICT(book_id) DO UPDATE SET value=excluded.value",params![book_id,value.to_string()]).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO app_reading_active(id,book_id) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET book_id=excluded.book_id",params![book_id]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e|e.to_string())
}
fn load_merged_state_inner(tx:&Connection)->Result<Option<String>,String>{
    let raw:Option<String>=tx.query_row("SELECT value FROM app_state WHERE id=1",[],|row|row.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(raw)=raw else{return Ok(None)};
    let active:Option<String>=tx.query_row("SELECT book_id FROM app_reading_active WHERE id=1",[],|row|row.get(0)).optional().map_err(|e|e.to_string())?;
    if active.is_none(){return Ok(Some(raw))}
    let mut rows=std::collections::HashMap::<String,serde_json::Value>::new();
    {
        let mut stmt=tx.prepare("SELECT book_id,value FROM app_reading").map_err(|e|e.to_string())?;
        let data=stmt.query_map([],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
        for row in data{
            let (id,value)=row.map_err(|e|e.to_string())?;
            if let Ok(value)=serde_json::from_str::<serde_json::Value>(&value){
                if validate_reading(&value).ok()==Some(id.as_str()){rows.insert(id,value);}
            }
        }
    }
    let mut state:serde_json::Value=serde_json::from_str(&raw).map_err(|e|e.to_string())?;
    let mut valid_active=false;
    if let Some(books)=state["books"].as_array_mut(){
        for book in books{
            let Some(id)=book["id"].as_str() else{continue};
            if active.as_deref()==Some(id){valid_active=true}
            let Some(value)=rows.get(id) else{continue};
            let chapter_id=value["position"]["chapterId"].as_str().unwrap_or("");
            let valid=book["chapters"].as_array().is_some_and(|chapters|chapters.iter().any(|c|c["id"].as_str()==Some(chapter_id)));
            if valid{
                book["position"]=value["position"].clone();
                if let Some(time)=value.get("lastReadAt"){book["lastReadAt"]=time.clone();}
            }
        }
    }
    if valid_active{state["activeBookId"]=serde_json::Value::String(active.unwrap());}
    let merged=state.to_string();
    Ok(Some(merged))
}
fn load_merged_state(conn:&mut Connection)->Result<Option<String>,String>{
    let tx=conn.transaction().map_err(|e|e.to_string())?;
    let data=load_merged_state_inner(&tx)?;
    tx.commit().map_err(|e|e.to_string())?;
    Ok(data)
}
fn write_snapshot(conn:&Connection,value:&str)->Result<(),String>{
    if value.len()>MAX_STATE{return Err("本地数据库快照超过 192 MiB，请清理缓存或书籍".into());}
    let parsed:serde_json::Value=serde_json::from_str(value).map_err(|e|e.to_string())?;
    if parsed["version"]!=1||!parsed["books"].is_array()||!parsed["sources"].is_array(){return Err("数据结构不正确".into());}
    // The SQLite trigger clears old overlays in the same transaction as the
    // baseline update, including a write from an older ZRead executable.
    conn.execute("INSERT INTO app_state(id,value) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET value=excluded.value",params![value]).map_err(|e|e.to_string())?;
    Ok(())
}
fn body_key(book_id:&str,source_id:&str,chapter_id:&str)->Result<String,String>{
    if book_id.is_empty()||book_id.len()>128||source_id.len()>12000||chapter_id.is_empty()||chapter_id.len()>16384{
        return Err("正文缓存标识无效".into());
    }
    serde_json::to_string(&[book_id,source_id,chapter_id]).map_err(|e|e.to_string())
}
fn write_split_snapshot_inner(tx:&Connection,value:&str)->Result<(),String>{
    // Keep legacy data, body writes/removals, metadata replacement and progress
    // overlay clearing atomic. A rejected snapshot mutates no durable row.
    if value.len()>MAX_STATE{return Err("本地数据超过 192 MiB".into())}
    let mut state:serde_json::Value=serde_json::from_str(value).map_err(|e|e.to_string())?;
    if state["version"]!=1||!state["books"].is_array()||!state["sources"].is_array(){return Err("数据结构不正确".into())}
    let mut existing=std::collections::HashMap::<String,i64>::new();
    {
        let mut stmt=tx.prepare("SELECT cache_key,encoded_bytes FROM chapter_body").map_err(|e|e.to_string())?;
        let data=stmt.query_map([],|row|Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?))).map_err(|e|e.to_string())?;
        for row in data{let (key,bytes)=row.map_err(|e|e.to_string())?;existing.insert(key,bytes);}
    }
    let mut keep=std::collections::HashSet::new();
    let mut body_bytes:usize=0;
    let mut insert=tx.prepare("INSERT INTO chapter_body(cache_key,body,encoded_bytes) VALUES(?1,?2,?3) ON CONFLICT(cache_key) DO UPDATE SET body=excluded.body,encoded_bytes=excluded.encoded_bytes WHERE chapter_body.body!=excluded.body").map_err(|e|e.to_string())?;
    for book in state["books"].as_array_mut().unwrap(){
        let id=book["id"].as_str().ok_or("书籍标识缺失")?.to_owned();
        let source=book["sourceId"].as_str().unwrap_or("").to_owned();
        let local=book["kind"].as_str()==Some("local");
        let chapters=book["chapters"].as_array_mut().ok_or("章节列表缺失")?;
        for chapter in chapters{
            let chapter_id=chapter["id"].as_str().ok_or("章节标识缺失")?;
            let key=body_key(&id,&source,chapter_id)?;
            let obj=chapter.as_object_mut().ok_or("章节格式错误")?;
            let text=obj.remove("text");
            let cached=obj.get("cached").and_then(|v|v.as_bool()).unwrap_or(false);
            if text.is_none()&&!cached{
                if local{return Err("本地正文缺失，已中止保存".into())}
                obj.remove("cached");obj.remove("cachedBytes");continue;
            }
            if !keep.insert(key.clone()){return Err("章节缓存身份重复".into())}
            let old=existing.remove(&key);
            let bytes=if let Some(text)=text{
                let body=text.as_str().ok_or("正文格式错误")?;
                let size=serde_json::to_string(body).map_err(|e|e.to_string())?.len();
                if size>8*1024*1024{return Err("单章正文容量超限".into())}
                insert.execute(params![key,body,size as i64]).map_err(|e|e.to_string())?;
                size
            }else{
                let old=old.ok_or("独立正文缓存缺失，原数据保留")?;
                if old<0||old>8*1024*1024||obj.get("cachedBytes").and_then(|x|x.as_u64())!=Some(old as u64){return Err("正文缓存大小不一致，原数据保留".into())}
                old as usize
            };
            body_bytes=body_bytes.checked_add(bytes).ok_or("正文总容量异常")?;
            if body_bytes>MAX_STATE{return Err("本地正文超过 192 MiB".into())}
            obj.insert("cached".into(),serde_json::Value::Bool(true));
            obj.insert("cachedBytes".into(),serde_json::json!(bytes));
        }
    }
    drop(insert);
    let metadata=state.to_string();
    if body_bytes.saturating_add(metadata.len())>MAX_STATE{return Err("本地数据超过 192 MiB，请清理缓存".into())}
    {
        let mut remove=tx.prepare("DELETE FROM chapter_body WHERE cache_key=?1").map_err(|e|e.to_string())?;
        for key in existing.keys(){remove.execute(params![key]).map_err(|e|e.to_string())?;}
    }
    // Metadata is already validated above; no second large JSON parse.
    tx.execute("INSERT INTO app_state(id,value) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET value=excluded.value",params![metadata]).map_err(|e|e.to_string())?;
    Ok(())
}
fn write_split_snapshot(conn:&mut Connection,value:&str)->Result<(),String>{
    let tx=conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    write_split_snapshot_inner(&tx,value)?;
    tx.commit().map_err(|e|e.to_string())
}
fn migrate_and_load(conn:&mut Connection)->Result<Option<String>,String>{
    let tx=conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    let Some(raw)=load_merged_state_inner(&tx)? else{return Ok(None)};
    let value:serde_json::Value=serde_json::from_str(&raw).map_err(|e|e.to_string())?;
    let legacy=value["books"].as_array().is_some_and(|books|books.iter().any(|b|b["chapters"].as_array().is_some_and(|chapters|chapters.iter().any(|c|c.get("text").is_some()))));
    let result=if legacy{write_split_snapshot_inner(&tx,&raw)?;load_merged_state_inner(&tx)?}else{Some(raw)};
    tx.commit().map_err(|e|e.to_string())?;
    Ok(result)
}
#[tauri::command]
fn load_state(app:tauri::AppHandle)->Result<Option<String>,String>{
    migrate_and_load(&mut database(&app)?)
}
#[tauri::command]
fn save_state(app:tauri::AppHandle,value:String)->Result<(),String>{
    write_split_snapshot(&mut database(&app)?,&value)
}
#[tauri::command]
fn save_reading_progress(app:tauri::AppHandle,value:serde_json::Value)->Result<(),String>{
    save_reading(&mut database(&app)?,value)
}
#[tauri::command]
fn load_chapter_body(app:tauri::AppHandle,book_id:String,source_id:String,chapter_id:String)->Result<Option<String>,String>{
    let key=body_key(&book_id,&source_id,&chapter_id)?;
    database(&app)?.query_row("SELECT body FROM chapter_body WHERE cache_key=?1",params![key],|row|row.get(0)).optional().map_err(|e|e.to_string())
}
/// Bounded, ordered read for backup export. No arbitrary path or SQL.
fn read_body_batch(conn:&Connection,book_id:&str,source_id:&str,chapter_ids:&[String])->Result<Vec<Option<String>>,String>{
    if chapter_ids.len()>64{return Err("单次正文读取最多 64 章".into())}
    let mut stmt=conn.prepare("SELECT body,encoded_bytes FROM chapter_body WHERE cache_key=?1").map_err(|e|e.to_string())?;
    let mut result=Vec::with_capacity(chapter_ids.len());let mut total=0usize;
    for id in chapter_ids{
        let key=body_key(book_id,source_id,id)?;
        let row:Option<(String,i64)>=stmt.query_row(params![key],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
        if let Some((text,bytes))=row{
            if bytes<0||bytes>8*1024*1024{return Err("正文缓存大小无效".into())}
            total=total.saturating_add(bytes as usize);
            if total>16*1024*1024{return Err("批量正文超过 16 MiB".into())}
            result.push(Some(text));
        }else{result.push(None)}
    }
    Ok(result)
}
#[tauri::command]
fn load_chapter_bodies(app:tauri::AppHandle,book_id:String,source_id:String,chapter_ids:Vec<String>)->Result<Vec<Option<String>>,String>{
    read_body_batch(&database(&app)?,&book_id,&source_id,&chapter_ids)
}
fn public_v4(ip: Ipv4Addr) -> bool {
    let [a,b,c,_] = ip.octets();
    !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_multicast() || ip.is_broadcast()
        || ip.is_unspecified() || a == 0 || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 192 && b == 88 && c == 99)
        || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
        || (a == 203 && b == 0 && c == 113))
}
fn sensitive_name(name:&str)->bool{
    matches!(name.to_ascii_lowercase().as_str(),"password"|"passwd"|"token"|"access_token"|"authorization"|"cookie"|"secret"|"api-key"|"api_key"|"apikey"|"session"|"sessionid")
}
fn validate_url(origin: &str, target: &str) -> Result<Url,String> {
    let origin = Url::parse(origin).map_err(|_|"书源地址无效".to_string())?;
    let url = Url::parse(target).map_err(|_|"请求地址无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.origin() != origin.origin()
        || url.password().is_some() || !url.username().is_empty() || origin.password().is_some()
        || !origin.username().is_empty() || url.host_str().is_none()
        || !matches!(url.host(), Some(url::Host::Domain(_)))
        || url.port().is_some() {
        return Err("基础版只允许同源公网 HTTP/HTTPS 默认端口请求".into());
    }
    if url.query_pairs().any(|(k,_)|sensitive_name(&k)){return Err("请求 URL 包含凭据字段".into());}
    let host = url.host_str().unwrap().trim_end_matches('.');
    if !host.contains('.') || host.ends_with(".local") || host.ends_with(".localhost") || host == "localhost" {
        return Err("不允许访问本地或非公网主机".into());
    }
    Ok(url)
}
// Defense in depth: the native side treats all frontend IPC as untrusted.
fn request_options(origin:&str,value:Option<serde_json::Value>)->Result<(reqwest::Method,reqwest::header::HeaderMap,Option<String>),String>{
    use reqwest::{Method,header::{HeaderMap,HeaderName,HeaderValue}};
    let mut headers=HeaderMap::new();
    let Some(value)=value else{return Ok((Method::GET,headers,None));};
    if value.is_null(){return Ok((Method::GET,headers,None));}
    let obj=value.as_object().ok_or("请求计划必须是对象")?;
    for key in obj.keys(){if !matches!(key.as_str(),"method"|"headers"|"body"){return Err("无效请求计划字段".into());}}
    let raw_method=match obj.get("method"){None=>"GET",Some(v)=>v.as_str().ok_or("请求方法必须是文本")?};
    let method=match raw_method{
        "GET"=>Method::GET,"POST"=>Method::POST,_=>return Err("仅支持 GET/POST".into())
    };
    if let Some(raw)=obj.get("headers"){
        let h=raw.as_object().ok_or("请求头必须是对象")?;
        if h.len()>8{return Err("请求头数量过多".into());}
        for (key,value) in h{
            let name=key.to_ascii_lowercase();
            if !matches!(name.as_str(),"accept"|"accept-language"|"user-agent"|"referer"|"content-type"){return Err(format!("禁止请求头 {key}"));}
            let content=value.as_str().ok_or("请求头必须是文本")?;
            if content.is_empty()||content.len()>2048||content.bytes().any(|b| !(32..=126).contains(&b)){return Err("请求头存在非法字符或超限".into());}
            if name=="referer"{validate_url(origin,content)?;}
            if name=="content-type"{
                let mut parts=content.split(';');
                let ct=parts.next().unwrap_or("").trim().to_ascii_lowercase();
                if !matches!(ct.as_str(),"application/x-www-form-urlencoded"|"application/json"|"text/plain"){return Err("不支持 Content-Type".into());}
                for p in parts{
                    let p=p.trim().to_ascii_lowercase();
                    let Some(charset)=p.strip_prefix("charset=") else{return Err("Content-Type 参数不受支持".into());};
                    if charset.is_empty()||charset.len()>30||!charset.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'){return Err("字符编码参数无效".into());}
                }
            }
            let hn=HeaderName::from_bytes(name.as_bytes()).map_err(|e|e.to_string())?;
            let hv=HeaderValue::from_str(content).map_err(|e|e.to_string())?;
            headers.insert(hn,hv);
        }
    }
    let body=match obj.get("body"){
        Some(v) if !v.is_null()=>Some(v.as_str().ok_or("请求体必须是文本")?.to_owned()),
        _=>None,
    };
    if method==Method::GET&&body.is_some(){return Err("GET 请求不允许正文".into());}
    if method==Method::POST{
        let body_ref=body.as_deref().ok_or("POST 请求必须提供正文")?;
        if body_ref.len()>MAX_REQUEST_BODY{return Err("请求体超过 64 KiB".into());}
        let ct=headers.get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        if ct=="application/x-www-form-urlencoded"{
            if url::form_urlencoded::parse(body_ref.as_bytes()).any(|(k,_)|sensitive_name(&k)){return Err("请求体包含凭据字段".into());}
        }else if ct=="application/json"{
            let data:serde_json::Value=serde_json::from_str(body_ref).map_err(|_|"JSON 请求体格式无效")?;
            fn validate_json(v:&serde_json::Value,depth:usize)->bool{
                if depth>12{return false;}
                match v{
                    serde_json::Value::Object(o)=>o.iter().all(|(k,v)|!sensitive_name(k)&&!matches!(k.as_str(),"__proto__"|"constructor"|"prototype")&&validate_json(v,depth+1)),
                    serde_json::Value::Array(a)=>a.iter().all(|v|validate_json(v,depth+1)),
                    _=>true,
                }
            }
            if !validate_json(&data,0){return Err("JSON 请求体包含凭据或嵌套过深".into());}
        }else{return Err("POST 仅支持表单或 JSON 正文".into());}
    }
    Ok((method,headers,body))
}
#[tauri::command]
async fn fetch_html(origin: String, url: String, request:Option<serde_json::Value>) -> Result<String,String> {
    let url = validate_url(&origin,&url)?;
    let (method,headers,body)=request_options(&origin,request)?;
    let host = url.host_str().unwrap().to_owned();
    let port = url.port_or_known_default().ok_or("端口无效")?;
    let addresses = tokio::time::timeout(Duration::from_secs(4), tokio::net::lookup_host((host.as_str(),port)))
        .await.map_err(|_|"DNS 查询超时")?.map_err(|_| "DNS 查询失败")?
        .collect::<Vec<SocketAddr>>();
    // 基础版只访问经过验证的公网 IPv4；固定已验证地址，防止第二次解析指向私网。
    let mut public = Vec::new();
    for addr in addresses {
        match addr.ip() {
            IpAddr::V4(ip) if public_v4(ip) => public.push(addr),
            IpAddr::V4(_) => return Err("DNS 返回了非公网 IPv4".into()),
            IpAddr::V6(_) => {}
        }
    }
    if public.is_empty() { return Err("缺少可用公网 IPv4 地址".into()); }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(5)).no_proxy().redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(&host, &public).user_agent("ZRead/0.1")
        .build().map_err(|e| e.to_string())?;
    let mut builder=client.request(method,url).headers(headers);
    if let Some(body)=body{builder=builder.body(body);}
    let mut response = builder.send().await.map_err(|e| if e.is_timeout(){"请求超时"}else if e.is_connect(){"连接失败"}else{"请求失败"})?;
    if !response.status().is_success() {return Err(format!("HTTP {}（暂不支持重定向或登录）",response.status()));}
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    if !content_type.is_empty() && !content_type.to_ascii_lowercase().starts_with("text/") && !content_type.to_ascii_lowercase().starts_with("application/xhtml") && !content_type.to_ascii_lowercase().starts_with("application/json") {
        return Err("仅支持 HTML/JSON/文本响应".into());
    }
    if response.content_length().is_some_and(|len|len > MAX_HTML as u64) { return Err("响应超过 2 MiB".into()); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e|if e.is_timeout(){"读取响应超时"}else{"读取响应失败"})? {
        if bytes.len()+chunk.len()>MAX_HTML {return Err("响应超过 2 MiB".into());}
        bytes.extend_from_slice(&chunk);
    }
    let lower = content_type.to_ascii_lowercase();
    if let Some(charset) = lower.split("charset=").nth(1) {
        let label=charset.split(';').next().unwrap_or("").trim().trim_matches('"');
        if let Some(enc)=encoding_rs::Encoding::for_label(label.as_bytes()) {
            let (text,_,replaced)=enc.decode(&bytes);
            if replaced {return Err("响应字符编码转换失败".into());}
            return Ok(text.into_owned());
        }
    }
    if let Ok(text) = String::from_utf8(bytes.clone()) { return Ok(text); }
    let (text,_,replaced)=encoding_rs::GB18030.decode(&bytes);
    if replaced { return Err("无法识别网页字符编码".into()); }
    Ok(text.into_owned())
}
pub fn run() {
    tauri::Builder::default().invoke_handler(tauri::generate_handler![load_state,save_state,save_reading_progress,load_chapter_body,load_chapter_bodies,fetch_html,updater::check_update,updater::apply_update,fonts::list_system_fonts])
        .run(tauri::generate_context!()).expect("ZRead 启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn legacy_snapshot_overlay_and_atomic_clear(){
        use serde_json::json;
        let mut conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE app_state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);").unwrap();
        let old=json!({"version":1,"books":[{"id":"a","chapters":[{"id":"one","text":"one"},{"id":"two","text":"two"}],"position":{"chapterId":"one","ratio":0}},{"id":"b","chapters":[{"id":"x"}],"position":{"chapterId":"x","ratio":0}}],"sources":[],"activeBookId":"a"});
        conn.execute("INSERT INTO app_state(id,value) VALUES(1,?1)",params![old.to_string()]).unwrap();
        initialize_database(&conn).unwrap();
        save_reading(&mut conn,json!({"bookId":"a","position":{"chapterId":"two","ratio":0.8,"anchor":"section"},"lastReadAt":100})).unwrap();
        save_reading(&mut conn,json!({"bookId":"b","position":{"chapterId":"x","ratio":0.3}})).unwrap();
        let first:serde_json::Value=serde_json::from_str(&load_merged_state(&mut conn).unwrap().unwrap()).unwrap();
        assert_eq!(first["books"][0]["position"]["chapterId"],"two");
        assert_eq!(first["books"][0]["chapters"][0]["text"],"one");
        assert_eq!(first["activeBookId"],"b");
        assert_eq!(first["books"][1]["position"]["ratio"],0.3);
        let raw:String=conn.query_row("SELECT value FROM app_state WHERE id=1",[],|r|r.get(0)).unwrap();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&raw).unwrap(),old);
        // Full snapshot replacing a source clears even same-book stale overlays.
        write_snapshot(&conn,&old.to_string()).unwrap();
        let count:i64=conn.query_row("SELECT count(*) FROM app_reading",[],|r|r.get(0)).unwrap();
        assert_eq!(count,0);
        assert_eq!(serde_json::from_str::<serde_json::Value>(&load_merged_state(&mut conn).unwrap().unwrap()).unwrap(),old);
        assert!(save_reading(&mut conn,json!({"bookId":"a","position":{"chapterId":"one","ratio":3}})).is_err());
        assert!(save_reading(&mut conn,json!({"bookId":"a","position":{"chapterId":"one","ratio":0.5,"anchor":"text","offset":-1}})).is_err());
        save_reading(&mut conn,json!({"bookId":"a","position":{"chapterId":"two","ratio":0.5,"anchor":"text","offset":2}})).unwrap();
        let anchored:serde_json::Value=serde_json::from_str(&load_merged_state(&mut conn).unwrap().unwrap()).unwrap();
        assert_eq!(anchored["books"][0]["position"]["offset"],2);
        save_reading(&mut conn,json!({"bookId":"a","position":{"chapterId":"removed","ratio":0.1}})).unwrap();
        let restored:serde_json::Value=serde_json::from_str(&load_merged_state(&mut conn).unwrap().unwrap()).unwrap();
        assert_eq!(restored["books"][0]["position"]["chapterId"],"one");
    }
    #[test] fn separate_body_migration_atomicity_and_source_identity(){
        use serde_json::json;
        let mut conn=Connection::open_in_memory().unwrap();
        initialize_database(&conn).unwrap();
        let old=json!({"version":1,"books":[{"id":"local","kind":"local","chapters":[{"id":"one","text":"测试正文"}],"position":{"chapterId":"one","ratio":0}},{"id":"web","kind":"online","sourceId":"https://a.example","chapters":[{"id":"chapter","text":"old cache"}],"position":{"chapterId":"chapter","ratio":0}}],"sources":[],"activeBookId":"local"});
        write_snapshot(&conn,&old.to_string()).unwrap();
        save_reading(&mut conn,json!({"bookId":"local","position":{"chapterId":"one","ratio":0.4}})).unwrap();
        let lean:serde_json::Value=serde_json::from_str(&migrate_and_load(&mut conn).unwrap().unwrap()).unwrap();
        assert_eq!(lean["books"][0]["position"]["ratio"],0.4);
        assert!(lean["books"][0]["chapters"][0].get("text").is_none());
        assert_eq!(lean["books"][0]["chapters"][0]["cached"],true);
        let k=body_key("local","","one").unwrap();
        let read=|conn:&Connection,key:&str|->String{conn.query_row("SELECT body FROM chapter_body WHERE cache_key=?1",params![key],|r|r.get(0)).unwrap()};
        assert_eq!(read(&conn,&k),"测试正文");
        let mut changed=lean.clone();
        changed["books"][1]["sourceId"]=json!("https://b.example");
        assert!(write_split_snapshot(&mut conn,&changed.to_string()).is_err());
        assert_eq!(read(&conn,&body_key("web","https://a.example","chapter").unwrap()),"old cache");
        changed["books"][1]["chapters"][0]["text"]=json!("new cache");
        changed["books"][0]["chapters"][0]["text"]=json!("new local");
        conn.execute_batch("CREATE TRIGGER forced_failure BEFORE UPDATE ON app_state BEGIN SELECT RAISE(ABORT,'forced'); END;").unwrap();
        assert!(write_split_snapshot(&mut conn,&changed.to_string()).is_err());
        assert_eq!(read(&conn,&k),"测试正文");
        assert_eq!(read(&conn,&body_key("web","https://a.example","chapter").unwrap()),"old cache");
        conn.execute_batch("DROP TRIGGER forced_failure").unwrap();
        write_split_snapshot(&mut conn,&changed.to_string()).unwrap();
        assert_eq!(read(&conn,&k),"new local");
        assert_eq!(read(&conn,&body_key("web","https://b.example","chapter").unwrap()),"new cache");
        let count:i64=conn.query_row("SELECT count(*) FROM chapter_body",[],|r|r.get(0)).unwrap();
        assert_eq!(count,2);
        let metadata=migrate_and_load(&mut conn).unwrap().unwrap();
        write_split_snapshot(&mut conn,&metadata).unwrap();
        assert_eq!(read(&conn,&k),"new local");
    }
    #[test] fn large_snapshot_reopen_and_failed_restore_is_atomic(){
        let mut conn=Connection::open_in_memory().unwrap();initialize_database(&conn).unwrap();
        let books:Vec<serde_json::Value>=(0..20).map(|i|{
            let chapters:Vec<_>=(0..200).map(|j|serde_json::json!({"id":format!("c-{j}"),"title":format!("chapter {j}"),"text":format!("synthetic {i}:{j}").repeat(10)})).collect();
            serde_json::json!({"id":format!("b-{i}"),"kind":"local","title":"fixture","chapters":chapters,"position":{"chapterId":"c-100","ratio":0.3}})
        }).collect();
        let initial=serde_json::json!({"version":1,"books":books,"sources":[],"activeBookId":"b-19"});
        write_split_snapshot(&mut conn,&initial.to_string()).unwrap();
        let count:i64=conn.query_row("SELECT count(*) FROM chapter_body",[],|r|r.get(0)).unwrap();assert_eq!(count,4000);
        save_reading(&mut conn,serde_json::json!({"bookId":"b-19","position":{"chapterId":"c-199","ratio":0.7,"anchor":"text","offset":4}})).unwrap();
        let before=migrate_and_load(&mut conn).unwrap().unwrap();
        let mut damaged:serde_json::Value=serde_json::from_str(&before).unwrap();
        damaged["books"][0]["chapters"][0]["text"]=serde_json::json!("new body that must roll back");
        damaged["books"][19]["chapters"][199]["cachedBytes"]=serde_json::json!(1);
        assert!(write_split_snapshot(&mut conn,&damaged.to_string()).is_err());
        assert_eq!(migrate_and_load(&mut conn).unwrap().unwrap(),before);
        let stored:String=conn.query_row("SELECT body FROM chapter_body WHERE cache_key=?1",params![body_key("b-0","","c-0").unwrap()],|r|r.get(0)).unwrap();
        assert_eq!(stored,"synthetic 0:0".repeat(10));
        let batch=read_body_batch(&conn,"b-0","",&["c-0".into(),"missing".into(),"c-199".into()]).unwrap();
        assert_eq!(batch[0].as_deref(),Some(stored.as_str()));assert!(batch[1].is_none());assert!(batch[2].is_some());
        assert!(read_body_batch(&conn,"b-0","",&vec!["c-0".into();65]).is_err());
        let count:i64=conn.query_row("SELECT count(*) FROM chapter_body",[],|r|r.get(0)).unwrap();assert_eq!(count,4000);
    }
    #[test] fn denies_local_private_reserved_ipv4() {
        for address in ["127.0.0.1","10.1.1.1","192.168.0.1","169.254.169.254","100.64.0.1","0.0.0.0","192.0.2.1","224.0.0.1"] {
            assert!(!public_v4(address.parse().unwrap()),"{address}");
        }
        assert!(public_v4("8.8.8.8".parse().unwrap()));
    }
    #[test] fn request_options_deny_credentials_unsafe_headers_and_get_body(){
        use serde_json::json;
        let origin="https://example.com";
        assert!(request_options(origin,Some(json!({"method":"GET","headers":{"user-agent":"fixture"}}))).is_ok());
        assert!(request_options(origin,Some(json!({"method":"POST","headers":{"content-type":"application/x-www-form-urlencoded"},"body":"q=abc"}))).is_ok());
        assert!(request_options(origin,Some(json!({"method":"POST","headers":{"content-type":"application/json"},"body":"{\"keywords\":\"abc\"}"}))).is_ok());
        assert!(request_options(origin,Some(json!({"method":"GET","headers":{"Cookie":"bad"}}))).is_err());
        assert!(request_options(origin,Some(json!({"method":"GET","body":"bad"}))).is_err());
        assert!(request_options(origin,Some(json!({"method":"POST","headers":{"content-type":"application/x-www-form-urlencoded"},"body":"password=bad"}))).is_err());
        assert!(request_options(origin,Some(json!({"method":"GET","headers":{"referer":"https://other.example"}}))).is_err());
    }
    #[test] fn requires_same_origin() {
        assert!(validate_url("https://example.com","https://example.com/book").is_ok());
        assert!(validate_url("https://example.com","https://other.example/book").is_err());
        assert!(validate_url("http://127.0.0.1","http://127.0.0.1/a").is_err());
        assert!(validate_url("https://user@example.com","https://user@example.com/a").is_err());
        assert!(validate_url("https://example.com:8443","https://example.com:8443/a").is_err());
    }
}
