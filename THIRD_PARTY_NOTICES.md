# ZRead 0.2.x source and third-party notices

ZRead 0.1.x original code: Copyright (c) 2026 Zyq_Frank; the original MIT
notice is preserved in LICENSES/ZRead-MIT.txt. The combined 0.2.0 work is
distributed under GPL-3.0-only (LICENSE), as approved by the project owner.

## Legado upstream

The rule engine in src/legado/rules.ts adapts portions of GPL-3.0-licensed
LegadoTeam/legado at revision
948e54093a5efb169d466313f975dbab7b075d56:

https://github.com/LegadoTeam/legado/tree/948e54093a5efb169d466313f975dbab7b075d56

- app/src/main/java/io/legado/app/model/analyzeRule/RuleAnalyzer.kt
- app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSoup.kt
  (original attribution: GKF, 2018-01-25)
- app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByXPath.kt
- app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeByJSonPath.kt
- app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeRule.kt
- app/src/main/java/io/legado/app/model/webBook/BookChapterList.kt (TOC order prefix, adapted 2026-12-30)

Ported/modified 2026-12-29 for ZRead. Kotlin logic was translated into
TypeScript, using WebView DOM/XPath, JSONPath-Plus and RE2JS, with explicit
limitations and security bounds; this is not the entire Legado engine.
The URL and source pipeline (src/legado/requests.ts) are ZRead adaptations to the Legado AnalyzeUrl.kt and AnalyzeUrlNetworkOptions.kt contract at the same upstream revision. Only declarative, restricted GET/POST options are supported.
No code from the license-uncertain reader-rust desktop lineage is included.
No third-party live book sources, copyrighted novels, credentials, or
website scripts are distributed with the app.

## Other bundled components

Retained notices for Vue, Tauri API, jsonpath-plus, RE2JS, iconv-lite, buffer, JSON5, base64-js and ieee754 are in LICENSES/.
Rust and JavaScript dependencies are identified by Cargo.toml, package.json
and package-lock.json; each dependency retains its applicable license and
copyright. Full corresponding source and build instructions are available
in this public repository, https://github.com/zeng865170091/ZRead .
The GitHub Actions artifact is associated with its exact source commit.

- fflate 0.8.4 (MIT), bounded local EPUB ZIP extraction; see LICENSES/fflate-MIT.txt.

- QuickJS-Emscripten 0.32.0, @jitl/quickjs-wasmfile-release-sync and @jitl/quickjs-ffi-types (MIT; bundled QuickJS by Fabrice Bellard and Charlie Gordon; combined license notices in LICENSES/). Runs opted-in pure source scripts in a separate WASM worker without host functions.
