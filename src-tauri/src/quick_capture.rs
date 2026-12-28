use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedHotkey {
    pub key_code: u32,
    pub modifiers: u32,
}

// Carbon modifier flags
const CMD_KEY: u32 = 1 << 8;
const SHIFT_KEY: u32 = 1 << 9;
const OPTION_KEY: u32 = 1 << 11;
const CONTROL_KEY: u32 = 1 << 12;

fn key_name_to_macos_keycode(key: &str) -> Option<u32> {
    match key.to_ascii_lowercase().as_str() {
        "a" => Some(0x00),
        "s" => Some(0x01),
        "d" => Some(0x02),
        "f" => Some(0x03),
        "h" => Some(0x04),
        "g" => Some(0x05),
        "z" => Some(0x06),
        "x" => Some(0x07),
        "c" => Some(0x08),
        "v" => Some(0x09),
        "b" => Some(0x0B),
        "q" => Some(0x0C),
        "w" => Some(0x0D),
        "e" => Some(0x0E),
        "r" => Some(0x0F),
        "y" => Some(0x10),
        "t" => Some(0x11),
        "1" => Some(0x12),
        "2" => Some(0x13),
        "3" => Some(0x14),
        "4" => Some(0x15),
        "6" => Some(0x16),
        "5" => Some(0x17),
        "=" | "equal" => Some(0x18),
        "9" => Some(0x19),
        "7" => Some(0x1A),
        "-" | "minus" => Some(0x1B),
        "8" => Some(0x1C),
        "0" => Some(0x1D),
        "]" => Some(0x1E),
        "o" => Some(0x1F),
        "u" => Some(0x20),
        "[" => Some(0x21),
        "i" => Some(0x22),
        "p" => Some(0x23),
        "l" => Some(0x25),
        "j" => Some(0x26),
        "'" => Some(0x27),
        "k" => Some(0x28),
        ";" => Some(0x29),
        "\\" => Some(0x2A),
        "," => Some(0x2B),
        "/" => Some(0x2C),
        "n" => Some(0x2D),
        "m" => Some(0x2E),
        "." => Some(0x2F),
        "space" => Some(0x31),
        "`" | "backquote" => Some(0x32),
        "enter" | "return" => Some(0x24),
        "tab" => Some(0x30),
        "escape" | "esc" => Some(0x35),
        _ => None,
    }
}

pub fn parse_global_hotkey(spec: &str) -> Result<ParsedHotkey, String> {
    let mut modifiers: u32 = 0;
    let mut key_code: Option<u32> = None;

    for raw in spec.split('+') {
        let token = raw.trim();
        if token.is_empty() {
            continue;
        }
        match token.to_ascii_lowercase().as_str() {
            "cmd" | "command" | "meta" | "mod" | "cmdorctrl" | "super" => {
                modifiers |= CMD_KEY;
            }
            "shift" => {
                modifiers |= SHIFT_KEY;
            }
            "alt" | "option" | "opt" => {
                modifiers |= OPTION_KEY;
            }
            "ctrl" | "control" => {
                modifiers |= CONTROL_KEY;
            }
            other => {
                if key_code.is_some() {
                    return Err(format!("Multiple keys in shortcut: {}", spec));
                }
                key_code = key_name_to_macos_keycode(other);
                if key_code.is_none() {
                    return Err(format!("Unsupported shortcut key: {}", other));
                }
            }
        }
    }

    let Some(code) = key_code else {
        return Err(format!("Missing key in shortcut: {}", spec));
    };
    if modifiers == 0 {
        return Err("Global hotkey must include at least one modifier".to_string());
    }
    Ok(ParsedHotkey {
        key_code: code,
        modifiers,
    })
}

#[cfg(target_os = "macos")]
mod macos_hotkey {
    use super::ParsedHotkey;
    use std::ffi::c_void;
    use std::sync::{Arc, LazyLock, Mutex};

    type OSStatus = i32;
    type EventTargetRef = *mut c_void;
    type EventHandlerCallRef = *mut c_void;
    type EventRef = *mut c_void;
    type EventHandlerRef = *mut c_void;
    type EventHotKeyRef = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct EventTypeSpec {
        event_class: u32,
        event_kind: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct EventHotKeyID {
        signature: u32,
        id: u32,
    }

    const K_EVENT_CLASS_KEYBOARD: u32 = u32::from_be_bytes(*b"keyb");
    const K_EVENT_HOT_KEY_PRESSED: u32 = 5;
    const K_EVENT_PARAM_DIRECT_OBJECT: u32 = u32::from_be_bytes(*b"----");
    const TYPE_EVENT_HOT_KEY_ID: u32 = u32::from_be_bytes(*b"hkid");
    const EVENT_NOT_HANDLED_ERR: OSStatus = -9874;
    const MONOMD_HOTKEY_SIG: u32 = u32::from_be_bytes(*b"MMQC");
    const MONOMD_HOTKEY_ID: u32 = 1;

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn GetApplicationEventTarget() -> EventTargetRef;
        fn InstallEventHandler(
            in_target: EventTargetRef,
            in_handler: extern "C" fn(EventHandlerCallRef, EventRef, *mut c_void) -> OSStatus,
            in_num_types: u32,
            in_list: *const EventTypeSpec,
            in_user_data: *mut c_void,
            out_ref: *mut EventHandlerRef,
        ) -> OSStatus;
        fn GetEventParameter(
            in_event: EventRef,
            in_name: u32,
            in_desired_type: u32,
            out_actual_type: *mut u32,
            in_buffer_size: usize,
            out_actual_size: *mut usize,
            out_data: *mut c_void,
        ) -> OSStatus;
        fn RegisterEventHotKey(
            in_hot_key_code: u32,
            in_hot_key_modifiers: u32,
            in_hot_key_id: EventHotKeyID,
            in_target: EventTargetRef,
            in_options: u32,
            out_ref: *mut EventHotKeyRef,
        ) -> OSStatus;
        fn UnregisterEventHotKey(in_hot_key: EventHotKeyRef) -> OSStatus;
    }

    struct HotkeyHolder {
        handler_installed: bool,
        hotkey_ref: usize,
        last_parsed: Option<ParsedHotkey>,
        callback: Option<Arc<dyn Fn() + Send + Sync>>,
    }

    static HOLDER: LazyLock<Mutex<HotkeyHolder>> = LazyLock::new(|| {
        Mutex::new(HotkeyHolder {
            handler_installed: false,
            hotkey_ref: 0,
            last_parsed: None,
            callback: None,
        })
    });

    extern "C" fn hotkey_handler(
        _next_handler: EventHandlerCallRef,
        event: EventRef,
        _user_data: *mut c_void,
    ) -> OSStatus {
        let mut hk_id = EventHotKeyID::default();
        let status = unsafe {
            GetEventParameter(
                event,
                K_EVENT_PARAM_DIRECT_OBJECT,
                TYPE_EVENT_HOT_KEY_ID,
                std::ptr::null_mut(),
                std::mem::size_of::<EventHotKeyID>(),
                std::ptr::null_mut(),
                (&mut hk_id as *mut EventHotKeyID).cast::<c_void>(),
            )
        };
        if status != 0 || hk_id.signature != MONOMD_HOTKEY_SIG || hk_id.id != MONOMD_HOTKEY_ID {
            return EVENT_NOT_HANDLED_ERR;
        }
        let cb_opt = HOLDER.lock().ok().and_then(|g| g.callback.clone());
        if let Some(cb) = cb_opt {
            cb();
        }
        0
    }

    pub fn register(parsed: ParsedHotkey, cb: Arc<dyn Fn() + Send + Sync>) -> Result<(), String> {
        let mut guard = HOLDER
            .lock()
            .map_err(|_| "Hotkey lock poisoned".to_string())?;

        unsafe {
            let target = GetApplicationEventTarget();
            if target.is_null() {
                return Err("Failed to acquire Carbon event target".to_string());
            }

            if !guard.handler_installed {
                let spec = EventTypeSpec {
                    event_class: K_EVENT_CLASS_KEYBOARD,
                    event_kind: K_EVENT_HOT_KEY_PRESSED,
                };
                let mut handler_ref: EventHandlerRef = std::ptr::null_mut();
                let status = InstallEventHandler(
                    target,
                    hotkey_handler,
                    1,
                    &spec,
                    std::ptr::null_mut(),
                    &mut handler_ref,
                );
                if status != 0 {
                    return Err(format!("InstallEventHandler failed (OSStatus {})", status));
                }
                guard.handler_installed = true;
            }

            let prev_parsed = guard.last_parsed.clone();
            if guard.hotkey_ref != 0 {
                let _ = UnregisterEventHotKey(guard.hotkey_ref as EventHotKeyRef);
                guard.hotkey_ref = 0;
            }

            let hot_key_id = EventHotKeyID {
                signature: MONOMD_HOTKEY_SIG,
                id: MONOMD_HOTKEY_ID,
            };
            let mut hk_ref: EventHotKeyRef = std::ptr::null_mut();
            let status = RegisterEventHotKey(
                parsed.key_code,
                parsed.modifiers,
                hot_key_id,
                target,
                0,
                &mut hk_ref,
            );
            if status != 0 {
                if let Some(old) = prev_parsed {
                    let mut restored: EventHotKeyRef = std::ptr::null_mut();
                    if RegisterEventHotKey(
                        old.key_code,
                        old.modifiers,
                        hot_key_id,
                        target,
                        0,
                        &mut restored,
                    ) == 0
                    {
                        guard.hotkey_ref = restored as usize;
                    }
                }
                return Err(format!("RegisterEventHotKey failed (OSStatus {})", status));
            }
            guard.hotkey_ref = hk_ref as usize;
            guard.last_parsed = Some(parsed);
            guard.callback = Some(cb);
        }

        Ok(())
    }

    pub fn unregister() {
        if let Ok(mut guard) = HOLDER.lock() {
            if guard.hotkey_ref != 0 {
                unsafe {
                    let _ = UnregisterEventHotKey(guard.hotkey_ref as EventHotKeyRef);
                }
                guard.hotkey_ref = 0;
            }
            guard.last_parsed = None;
            guard.callback = None;
        }
    }
}

#[derive(Default)]
pub struct GlobalHotkeyManager;

impl GlobalHotkeyManager {
    pub fn new() -> Self {
        Self
    }

    pub fn set_hotkey(
        &self,
        enabled: bool,
        spec: &str,
        on_trigger: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<(), String> {
        if !enabled {
            #[cfg(target_os = "macos")]
            macos_hotkey::unregister();
            return Ok(());
        }

        let parsed = parse_global_hotkey(spec)?;

        #[cfg(target_os = "macos")]
        {
            macos_hotkey::register(parsed, on_trigger)?;
            Ok(())
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (parsed, on_trigger);
            Err("Global Quick Capture hotkey is currently supported on macOS only".to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_default_quick_capture_hotkey() {
        let parsed = parse_global_hotkey("Cmd+Shift+Space").unwrap();
        assert_eq!(parsed.key_code, 0x31);
        assert_eq!(parsed.modifiers, CMD_KEY | SHIFT_KEY);
    }

    #[test]
    fn parses_option_and_ctrl_variants() {
        let parsed = parse_global_hotkey("Mod+Alt+Ctrl+K").unwrap();
        assert_eq!(parsed.key_code, 0x28);
        assert_eq!(parsed.modifiers, CMD_KEY | OPTION_KEY | CONTROL_KEY);
    }

    #[test]
    fn rejects_shortcut_without_modifier() {
        assert!(parse_global_hotkey("Space").is_err());
        assert!(parse_global_hotkey("Cmd+Shift").is_err());
    }
}
