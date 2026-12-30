use serde_json::json;
use vnengine_core::assets::AssetSource;
use vnengine_core::model::{light_at, parallax, Layer};
use vnengine_pack::Package;
use vnengine_runtime::{Runtime, RuntimeEvent};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Player {
    package: Package,
    runtime: Runtime,
}

#[wasm_bindgen]
impl Player {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8]) -> Result<Player, String> {
        let package = Package::from_reader(std::io::Cursor::new(bytes))
            .map_err(|error| format!("{error:#}"))?;
        let runtime = Runtime::new(package.script().clone());
        Ok(Self { package, runtime })
    }

    pub fn config(&self) -> String {
        json!(self.package.config()).to_string()
    }

    pub fn asset(&self, path: &str) -> Option<Vec<u8>> {
        self.package.read(path).ok()
    }

    pub fn save(&self) -> String {
        serde_json::to_string(&self.runtime.capture()).unwrap()
    }

    pub fn persistent(&self) -> String {
        let vnengine_core::Value::Dict(vars) = self.runtime.persistent() else {
            return json!([{}, self.runtime.achievements]).to_string();
        };
        json!([vars, self.runtime.achievements]).to_string()
    }

    pub fn load(&mut self, snapshot: Option<String>, persistent: &str) -> Result<(), String> {
        let (vars, achievements) = serde_json::from_str(persistent).map_err(|e| e.to_string())?;
        let script = self.package.script().clone();
        self.runtime = match snapshot {
            Some(data) => Runtime::restore(
                script,
                serde_json::from_str(&data).map_err(|e| e.to_string())?,
            ),
            None => Runtime::new(script),
        };
        self.runtime.set_persistent(vars, achievements);
        Ok(())
    }

    pub fn act(&mut self, action: &str, index: usize, value: &str) -> Result<String, String> {
        let game = &mut self.runtime;
        match action {
            "menu" => game.resume_menu(index),
            "input" => game.resume_input(value.to_owned()),
            "confirm" => game.resume_confirm(index != 0),
            "screen" => {
                game.resume_screen(index);
                if game.is_on_screen() {
                    return Ok(json!(game.resume_display()).to_string());
                }
            }
            "hud" => {
                if !game.screen_action(value.parse().map_err(|_| "invalid screen")?, index) {
                    return Ok("null".into());
                }
            }
            "next" => (),
            _ => return Err("unknown action".into()),
        }
        Ok(json!(game.step()).to_string())
    }

    pub fn tick(&mut self, seconds: f32) -> Option<String> {
        self.runtime
            .update(seconds)
            .map(|event: RuntimeEvent| json!(event).to_string())
    }

    pub fn rich_text(&self, text: &str) -> String {
        json!(vnengine_core::richtext::parse_rich_text(text)).to_string()
    }

    pub fn audio_state(&self) -> String {
        json!({
            "music": self.runtime.music,
            "layers": self.runtime.music_layers,
            "channels": self.runtime.channels,
        })
        .to_string()
    }

    pub fn channel_ended(&mut self, name: &str) {
        self.runtime.channel_advance(name);
    }

    pub fn view(&self) -> String {
        json!({
            "screens": self.runtime.screens,
            "background": self.runtime.scene.background,
            "lighting": [self.runtime.scene.ambient, self.runtime.scene.lights],
        })
        .to_string()
    }

    /// Two RGBA planes for CSS multiply and color-dodge, sampled in screen space.
    pub fn light_maps(&self) -> Vec<u8> {
        const SIZE: usize = 256;
        let scene = &self.runtime.scene;
        let mut maps = vec![255; SIZE * SIZE * 8];
        let (shade, glow) = maps.split_at_mut(SIZE * SIZE * 4);
        for y in 0..SIZE {
            for x in 0..SIZE {
                let light = light_at(
                    (x as f32 + 0.5) / SIZE as f32,
                    (y as f32 + 0.5) / SIZE as f32,
                    &scene.lights,
                    scene.ambient,
                );
                for (channel, value) in light.into_iter().enumerate() {
                    // Approximate linear texture modulation in the browser's sRGB blend space.
                    let gain = value.max(0.0).powf(1.0 / 2.2);
                    let i = (y * SIZE + x) * 4 + channel;
                    shade[i] = (255.0 * gain.min(1.0)).round() as u8;
                    // Color-dodge divides by (1 - source).
                    glow[i] = (255.0 * (1.0 - gain.max(1.0).recip())).round() as u8;
                }
            }
        }
        maps
    }

    pub fn planes(&self) -> String {
        let layers = [
            Layer::Background,
            Layer::Midground,
            Layer::Foreground,
            Layer::Overlay,
        ];
        json!(layers.map(|layer| (layer, layer as u8, parallax(layer)))).to_string()
    }

    pub fn camera(&self, reduced_motion: bool) -> String {
        let scene = &self.runtime.scene;
        if reduced_motion {
            if let Some(anim) = &scene.camera_anim {
                return json!(anim.to).to_string();
            }
        }
        json!(scene.camera).to_string()
    }

    pub fn sprites(&self) -> String {
        let scene = &self.runtime.scene;
        json!({
            "active": scene.sprites,
            "exiting": scene.exiting,
            "backgrounds": scene.layer_bgs,
        })
        .to_string()
    }
}
