use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

pub fn tr(lang: &str, en: &'static str, pt: &'static str) -> &'static str {
    if lang == "pt" {
        pt
    } else {
        en
    }
}

pub fn build_app_menu<R: Runtime>(handle: &AppHandle<R>, lang: &str) -> tauri::Result<Menu<R>> {
    let settings_item =
        MenuItemBuilder::with_id("open-settings", tr(lang, "Settings…", "Configurações…"))
            .accelerator("CmdOrCtrl+,")
            .build(handle)?;

    let app_menu = SubmenuBuilder::new(handle, "MonoMD")
        .about(None)
        .separator()
        .item(&settings_item)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let new_note =
        MenuItemBuilder::with_id("new-note", tr(lang, "New Note", "Nova Nota")).build(handle)?;
    let new_canvas = MenuItemBuilder::with_id("new-canvas", tr(lang, "New Canvas", "Novo Canvas"))
        .build(handle)?;
    let quick_capture_item = MenuItemBuilder::with_id(
        "quick-capture",
        tr(lang, "Quick Capture…", "Captura Rápida…"),
    )
    .build(handle)?;
    let flashcards_item = MenuItemBuilder::with_id(
        "open-flashcards",
        tr(lang, "Flashcards Review…", "Revisão de Flashcards…"),
    )
    .build(handle)?;
    let writing_stats_item = MenuItemBuilder::with_id(
        "open-writing-stats",
        tr(
            lang,
            "Writing Stats & Goals…",
            "Estatísticas e Metas de Escrita…",
        ),
    )
    .build(handle)?;
    let daily_note = MenuItemBuilder::with_id(
        "open-daily-note",
        tr(lang, "Today's Daily Note", "Nota Diária de Hoje"),
    )
    .build(handle)?;
    let insert_template = MenuItemBuilder::with_id(
        "insert-template",
        tr(lang, "Insert Template…", "Inserir Template…"),
    )
    .build(handle)?;
    let new_from_template = MenuItemBuilder::with_id(
        "new-from-template",
        tr(
            lang,
            "New Note from Template…",
            "Nova Nota a partir de Template…",
        ),
    )
    .build(handle)?;
    let new_folder = MenuItemBuilder::with_id("new-folder", tr(lang, "New Folder…", "Nova Pasta…"))
        .build(handle)?;
    let rename_note = MenuItemBuilder::with_id(
        "rename-note",
        tr(lang, "Rename Current Note…", "Renomear Nota Atual…"),
    )
    .build(handle)?;
    let open_vault_item =
        MenuItemBuilder::with_id("open-vault", tr(lang, "Open Vault…", "Abrir Vault…"))
            .accelerator("CmdOrCtrl+O")
            .build(handle)?;
    let cloud_vault_item = MenuItemBuilder::with_id(
        "open-cloud-settings",
        tr(lang, "Cloud Vaults…", "Vaults na Nuvem…"),
    )
    .build(handle)?;
    let git_commit_item = MenuItemBuilder::with_id(
        "git-commit-push",
        tr(lang, "Git: Commit & Push…", "Git: Commit e Enviar…"),
    )
    .build(handle)?;
    let export_html_item = MenuItemBuilder::with_id(
        "export-html",
        tr(
            lang,
            "Export as Standalone HTML…",
            "Exportar como HTML Autocontido…",
        ),
    )
    .build(handle)?;
    let export_pdf_item = MenuItemBuilder::with_id(
        "export-pdf",
        tr(
            lang,
            "Export as PDF (Print)…",
            "Exportar como PDF (Imprimir)…",
        ),
    )
    .build(handle)?;
    let export_md_item = MenuItemBuilder::with_id(
        "export-markdown",
        tr(
            lang,
            "Export as Clean Markdown…",
            "Exportar como Markdown Limpo…",
        ),
    )
    .build(handle)?;
    let switcher_item = MenuItemBuilder::with_id(
        "open-switcher",
        tr(lang, "Quick Switcher…", "Troca Rápida…"),
    )
    .build(handle)?;
    let search_item = MenuItemBuilder::with_id(
        "global-search",
        tr(lang, "Global Vault Search…", "Busca Global no Vault…"),
    )
    .build(handle)?;
    let close_tab_item =
        MenuItemBuilder::with_id("close-tab", tr(lang, "Close Tab", "Fechar Aba")).build(handle)?;
    let toggle_pin_tab_item = MenuItemBuilder::with_id(
        "toggle-pin-tab",
        tr(lang, "Pin / Unpin Tab", "Fixar / Desafixar Aba"),
    )
    .build(handle)?;
    let close_other_tabs_item = MenuItemBuilder::with_id(
        "close-other-tabs",
        tr(lang, "Close Other Tabs", "Fechar Outras Abas"),
    )
    .build(handle)?;
    let close_all_tabs_item = MenuItemBuilder::with_id(
        "close-all-tabs",
        tr(lang, "Close All Tabs", "Fechar Todas as Abas"),
    )
    .build(handle)?;

    let import_item = MenuItemBuilder::with_id(
        "import-notes",
        tr(
            lang,
            "Import from Obsidian or Notion…",
            "Importar do Obsidian ou Notion…",
        ),
    )
    .build(handle)?;
    let kanban_item =
        MenuItemBuilder::with_id("open-kanban", tr(lang, "Kanban Board…", "Quadro Kanban…"))
            .build(handle)?;
    let agenda_item =
        MenuItemBuilder::with_id("open-agenda", tr(lang, "Agenda…", "Agenda…")).build(handle)?;
    let vault_health_item = MenuItemBuilder::with_id(
        "open-vault-health",
        tr(lang, "Check Vault Health…", "Checar Saúde do Vault…"),
    )
    .build(handle)?;

    let file_menu = SubmenuBuilder::new(handle, tr(lang, "File", "Arquivo"))
        .item(&new_note)
        .item(&new_canvas)
        .item(&quick_capture_item)
        .item(&daily_note)
        .item(&insert_template)
        .item(&new_from_template)
        .item(&new_folder)
        .item(&rename_note)
        .separator()
        .item(&kanban_item)
        .item(&agenda_item)
        .item(&flashcards_item)
        .item(&writing_stats_item)
        .separator()
        .item(&open_vault_item)
        .item(&cloud_vault_item)
        .item(&import_item)
        .item(&vault_health_item)
        .item(&git_commit_item)
        .separator()
        .item(&export_html_item)
        .item(&export_pdf_item)
        .item(&export_md_item)
        .separator()
        .item(&switcher_item)
        .item(&search_item)
        .separator()
        .item(&toggle_pin_tab_item)
        .item(&close_tab_item)
        .item(&close_other_tabs_item)
        .item(&close_all_tabs_item)
        .build()?;

    let cmd_palette = MenuItemBuilder::with_id(
        "open-commands",
        tr(lang, "Command Palette…", "Paleta de Comandos…"),
    )
    .build(handle)?;

    let edit_menu = SubmenuBuilder::new(handle, tr(lang, "Edit", "Editar"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&cmd_palette)
        .build()?;

    let mode_live =
        MenuItemBuilder::with_id("mode-live", tr(lang, "Live Mode", "Modo Live")).build(handle)?;
    let mode_raw = MenuItemBuilder::with_id(
        "mode-raw",
        tr(
            lang,
            "Raw Mode (Plain Markdown)",
            "Modo Raw (Markdown Puro)",
        ),
    )
    .build(handle)?;
    let mode_preview = MenuItemBuilder::with_id(
        "mode-preview",
        tr(
            lang,
            "Preview Mode (Read-only)",
            "Modo Preview (Somente Leitura)",
        ),
    )
    .build(handle)?;
    let fold_all = MenuItemBuilder::with_id(
        "fold-all",
        tr(lang, "Collapse All Headings", "Retrair Todos os Títulos"),
    )
    .build(handle)?;
    let unfold_all = MenuItemBuilder::with_id(
        "unfold-all",
        tr(lang, "Expand All Headings", "Expandir Todos os Títulos"),
    )
    .build(handle)?;
    let toggle_left = MenuItemBuilder::with_id(
        "toggle-left",
        tr(lang, "Toggle Left Panel", "Alternar Painel Esquerdo"),
    )
    .build(handle)?;
    let toggle_right = MenuItemBuilder::with_id(
        "toggle-right",
        tr(lang, "Toggle Right Panel", "Alternar Painel Direito"),
    )
    .build(handle)?;
    let open_graph =
        MenuItemBuilder::with_id("open-graph", tr(lang, "Global Graph", "Grafo Global"))
            .build(handle)?;
    let toggle_split = MenuItemBuilder::with_id(
        "toggle-split",
        tr(
            lang,
            "Toggle Split View (Side by Side)",
            "Alternar Split View (Lado a Lado)",
        ),
    )
    .build(handle)?;
    let toggle_zen =
        MenuItemBuilder::with_id("toggle-zen", tr(lang, "Zen Mode", "Modo Zen")).build(handle)?;
    let toggle_focus_mode = MenuItemBuilder::with_id(
        "toggle-focus-mode",
        tr(lang, "Focus / Typewriter Mode", "Modo Foco / Typewriter"),
    )
    .build(handle)?;
    let open_properties_table = MenuItemBuilder::with_id(
        "open-properties-table",
        tr(
            lang,
            "Properties / Notes Table…",
            "Tabela de Propriedades / Notas…",
        ),
    )
    .build(handle)?;
    let toggle_theme = MenuItemBuilder::with_id(
        "toggle-theme",
        tr(
            lang,
            "Toggle Light / Dark Theme",
            "Alternar Tema Claro / Escuro",
        ),
    )
    .build(handle)?;

    let view_menu = SubmenuBuilder::new(handle, tr(lang, "View", "Visualizar"))
        .item(&mode_live)
        .item(&mode_raw)
        .item(&mode_preview)
        .separator()
        .item(&fold_all)
        .item(&unfold_all)
        .separator()
        .item(&toggle_left)
        .item(&toggle_right)
        .item(&toggle_split)
        .item(&open_graph)
        .item(&open_properties_table)
        .item(&toggle_zen)
        .item(&toggle_focus_mode)
        .separator()
        .item(&toggle_theme)
        .build()?;

    let window_menu = SubmenuBuilder::new(handle, tr(lang, "Window", "Janela"))
        .minimize()
        .maximize()
        .fullscreen()
        .separator()
        .item(&PredefinedMenuItem::close_window(handle, None)?)
        .build()?;

    let shortcuts_help = MenuItemBuilder::with_id(
        "open-shortcuts",
        tr(lang, "Keyboard Shortcuts…", "Atalhos de Teclado…"),
    )
    .build(handle)?;
    let help_menu = SubmenuBuilder::new(handle, tr(lang, "Help", "Ajuda"))
        .item(&shortcuts_help)
        .build()?;

    MenuBuilder::new(handle)
        .items(&[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &window_menu,
            &help_menu,
        ])
        .build()
}
