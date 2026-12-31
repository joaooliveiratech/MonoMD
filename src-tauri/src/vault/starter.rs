use std::fs;
use std::path::{Path, PathBuf};

pub fn default_vault_path() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("MonoMdVault")
}

const PT0: &str = r#"# Bem-vindo ao MonoMD

O **MonoMD** é o seu **Segundo Cérebro** em Markdown puro — rápido, minimalista e 100% controlável pelo teclado (com suporte completo a mouse).

## Tudo se conecta
- Use wikilinks como [[Segundo Cérebro]] ou [[Atalhos de Teclado]] para conectar ideias.
- Links para notas que ainda não existem (ex.: [[Minha Primeira Ideia]]) criam a nota automaticamente ao abrir.
- Organize com tags como #monomd #produtividade #conhecimento.

## Modos de Edição
- **Live Preview (padrão):** o texto aparece formatado e revela o Markdown apenas na linha onde o cursor está.
- **Markdown Puro:** pressione `Cmd + E` a qualquer momento para alternar instantaneamente.

## Próximos passos
- [x] Abrir seu primeiro Vault local
- [ ] Pressionar `Cmd + P` para testar o **Quick Switcher**
- [ ] Pressionar `Cmd + K` para abrir a **Command Palette**
- [ ] Pressionar `Cmd + G` para explorar o **Grafo de Conexões**
- [ ] Digitar `/` em uma linha vazia para testar os **Slash Commands**

> Dica: pressione `Cmd + Enter` com o cursor sobre [[Atalhos de Teclado]] (ou `Cmd + Clique`) para navegar direto!
"#;

const PT1: &str = r#"# Segundo Cérebro

Um **Segundo Cérebro** transforma notas soltas em uma rede viva de conhecimento.

## Princípios no MonoMD
1. **Arquivos locais `.md`:** seus dados são seus, sem formato proprietário.
2. **Conexões bidirecionais:** veja no painel direito os *Backlinks* de [[Bem-vindo ao MonoMD]].
3. **Captura sem atrito:** use `Cmd + N` para criar notas ou `[[Novo Termo]]` enquanto escreve.

Veja também: [[Atalhos de Teclado]]

#conhecimento #segundo-cerebro
"#;

const PT2: &str = r#"# Atalhos de Teclado

O **MonoMD** foi desenhado para você nunca precisar tirar as mãos do teclado.

| Atalho | Ação |
| --- | --- |
| `Cmd + P` | Quick Switcher (buscar ou criar nota) |
| `Cmd + K` | Command Palette (todos os comandos) |
| `Cmd + E` | Alternar Live Preview / Markdown Puro |
| `Cmd + Shift + F` | Busca global no Vault |
| `Cmd + G` | Abrir Grafo de Conexões |
| `Cmd + B` | Mostrar/ocultar Sidebar esquerda |
| `Cmd + Shift + B` | Mostrar/ocultar Painel direito (Backlinks & Outline) |
| `Cmd + \` | Alternar foco (Sidebar ↔ Editor) |
| `Cmd + N` / `Cmd + W` | Nova nota / Fechar aba |
| `Cmd + [` / `Cmd + ]` | Voltar / Avançar histórico |
| `Cmd + Enter` | Seguir `[[wikilink]]` sob o cursor |
| `Cmd + Shift + Z` | Modo Zen (foco total) |

Voltar para [[Bem-vindo ao MonoMD]] ou explorar [[Segundo Cérebro]].

#atalhos #monomd
"#;

const EN0: &str = r#"# Welcome to MonoMD

**MonoMD** is your **Second Brain** in plain Markdown — fast, minimalist and 100% keyboard-driven (with full mouse support).

## Everything connects
- Use wikilinks like [[Second Brain]] or [[Keyboard Shortcuts]] to connect ideas.
- Links to notes that don't exist yet (e.g. [[My First Idea]]) create the note automatically when opened.
- Organize with tags like #monomd #productivity #knowledge.

## Editing Modes
- **Live Preview (default):** text is shown formatted and reveals Markdown only on the line where the cursor is.
- **Plain Markdown:** press `Cmd + E` at any time to switch instantly.

## Next steps
- [x] Open your first local Vault
- [ ] Press `Cmd + P` to try the **Quick Switcher**
- [ ] Press `Cmd + K` to open the **Command Palette**
- [ ] Press `Cmd + G` to explore the **Connection Graph**
- [ ] Type `/` on an empty line to try the **Slash Commands**

> Tip: press `Cmd + Enter` with the cursor on [[Keyboard Shortcuts]] (or `Cmd + Click`) to navigate straight there!
"#;

const EN1: &str = r#"# Second Brain

A **Second Brain** turns loose notes into a living network of knowledge.

## Principles in MonoMD
1. **Local `.md` files:** your data is yours, no proprietary format.
2. **Bidirectional connections:** see the *Backlinks* of [[Welcome to MonoMD]] in the right panel.
3. **Frictionless capture:** use `Cmd + N` to create notes or `[[New Term]]` while writing.

See also: [[Keyboard Shortcuts]]

#knowledge #second-brain
"#;

const EN2: &str = r#"# Keyboard Shortcuts

**MonoMD** was designed so you never have to take your hands off the keyboard.

| Shortcut | Action |
| --- | --- |
| `Cmd + P` | Quick Switcher (find or create note) |
| `Cmd + K` | Command Palette (all commands) |
| `Cmd + E` | Toggle Live Preview / Plain Markdown |
| `Cmd + Shift + F` | Global Vault search |
| `Cmd + G` | Open Connection Graph |
| `Cmd + B` | Show/hide left Sidebar |
| `Cmd + Shift + B` | Show/hide right Panel (Backlinks & Outline) |
| `Cmd + \` | Switch focus (Sidebar ↔ Editor) |
| `Cmd + N` / `Cmd + W` | New note / Close tab |
| `Cmd + [` / `Cmd + ]` | Back / Forward history |
| `Cmd + Enter` | Follow `[[wikilink]]` under cursor |
| `Cmd + Shift + Z` | Zen Mode (full focus) |

Back to [[Welcome to MonoMD]] or explore [[Second Brain]].

#shortcuts #monomd
"#;

pub fn ensure_starter_vault(vault_root: &Path, lang: Option<&str>) -> Result<(), String> {
    let pt = matches!(lang, Some(l) if l.starts_with("pt"));
    if !vault_root.exists() {
        let msg = if pt {
            "Falha ao criar vault"
        } else {
            "Failed to create vault"
        };
        fs::create_dir_all(vault_root).map_err(|e| format!("{}: {}", msg, e))?;
    }

    let is_empty = fs::read_dir(vault_root)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .all(|e| e.file_name().to_string_lossy().starts_with('.'));

    if is_empty {
        let (dir, welcome_name, second_name, shortcuts_name, welcome, second, shortcuts) = if pt {
            (
                "Conceitos",
                "Bem-vindo ao MonoMD.md",
                "Segundo Cérebro.md",
                "Atalhos de Teclado.md",
                PT0,
                PT1,
                PT2,
            )
        } else {
            (
                "Concepts",
                "Welcome to MonoMD.md",
                "Second Brain.md",
                "Keyboard Shortcuts.md",
                EN0,
                EN1,
                EN2,
            )
        };
        fs::create_dir_all(vault_root.join(dir)).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(welcome_name), welcome).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(dir).join(second_name), second).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(dir).join(shortcuts_name), shortcuts)
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}
