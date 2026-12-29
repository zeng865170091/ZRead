use std::{net::{IpAddr, Ipv4Addr, SocketAddr}, time::Duration};
use tauri::Manager;
use rusqlite::{params, Connection, OptionalExtension};
use url::Url;

const MAX_STATE: usize = 128 * 1024 * 1024;
const MAX_HTML: usize = 2 * 1024 * 1024;
const MAX_REQUEST_BODY: usize = 64 * 1024;
fn database(app: &tauri::AppHandle) -> Result<Connection, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    let conn = Connection::open(path.join("zread.sqlite3")).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(3)).map_err(|e| e.to_string())?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);").map_err(|e| e.to_string())?;
    Ok(conn)
}
#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let conn = database(&app)?;
    conn.query_row("SELECT value FROM app_state WHERE id=1", [], |row| row.get(0)).optional().map_err(|e| e.to_string())
}
#[tauri::command]
fn save_state(app: tauri::AppHandle, value: String) -> Result<(), String> {
    if value.len() > MAX_STATE {return Err("本地数据库快照超过 128 MiB，请清理缓存或书籍".into());}
    let parsed: serde_json::Value = serde_json::from_str(&value).map_err(|e| e.to_string())?;
    if parsed["version"] != 1 || !parsed["books"].is_array() || !parsed["sources"].is_array() {
        return Err("数据结构不正确".into());
    }
    let conn = database(&app)?;
    conn.execute("INSERT INTO app_state(id,value) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET value=excluded.value", params![value]).map_err(|e| e.to_string())?;
    Ok(())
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
        .await.map_err(|_|"DNS 查询超时")?.map_err(|e| e.to_string())?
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
    let mut response = builder.send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {return Err(format!("HTTP {}（暂不支持重定向或登录）",response.status()));}
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    if !content_type.is_empty() && !content_type.to_ascii_lowercase().starts_with("text/") && !content_type.to_ascii_lowercase().starts_with("application/xhtml") && !content_type.to_ascii_lowercase().starts_with("application/json") {
        return Err("仅支持 HTML/JSON/文本响应".into());
    }
    if response.content_length().is_some_and(|len|len > MAX_HTML as u64) { return Err("响应超过 2 MiB".into()); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e|e.to_string())? {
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
    tauri::Builder::default().invoke_handler(tauri::generate_handler![load_state,save_state,fetch_html])
        .run(tauri::generate_context!()).expect("ZRead 启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;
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
