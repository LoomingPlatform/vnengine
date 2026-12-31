param([string]$Project = "demo")
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
    cargo build --locked --release -p vnengine-web --target wasm32-unknown-unknown
    if ($LASTEXITCODE) { throw "WebAssembly build failed" }
    wasm-bindgen --target web --out-dir build/player target/wasm32-unknown-unknown/release/vnengine_web.wasm
    if ($LASTEXITCODE) { throw "wasm-bindgen failed" }
    cargo run --locked -p vnengine-pack -- --project $Project --output build/player/game.vnpkg
    if ($LASTEXITCODE) { throw "Project packaging failed" }
    Copy-Item web/index.html,web/player.js,web/background.js,web/audio.js -Destination build/player
} finally {
    Pop-Location
}
