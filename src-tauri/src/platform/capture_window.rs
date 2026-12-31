use super::menu::tr;
use crate::state::MenuLanguage;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

pub fn toggle_quick_capture_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick-capture") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
            let _ = win.emit("quick-capture:open", ());
        }
        return Ok(());
    }

    let lang = app
        .try_state::<MenuLanguage>()
        .map(|s| s.get())
        .unwrap_or_else(|| "en".to_string());
    let title = tr(&lang, "MonoMD Quick Capture", "MonoMD Captura Rápida");

    let win = WebviewWindowBuilder::new(
        app,
        "quick-capture",
        WebviewUrl::App("index.html?mode=quick-capture".into()),
    )
    .title(title)
    .inner_size(560.0, 290.0)
    .min_inner_size(440.0, 220.0)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .center()
    .build()
    .map_err(|e| format!("Failed to create Quick Capture window: {}", e))?;

    let win_clone = win.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
        }
    });

    let _ = win.show();
    let _ = win.set_focus();
    let _ = win.emit("quick-capture:open", ());
    Ok(())
}
