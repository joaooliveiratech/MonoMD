use super::*;
use std::fs;

const NOTES: &[(&str, &str)] = &[
    (
        "Bolo de chocolate",
        "Receita: farinha, ovos, açúcar, cacau e cobertura. Assar por 40 minutos.",
    ),
    (
        "Contrato Acme",
        "Reunião com o cliente sobre prazo de pagamento, multa e renovação do contrato.",
    ),
    (
        "Maratona",
        "Treino de corrida: 10 km na terça, tiros na quinta e longão no domingo.",
    ),
    (
        "Nginx",
        "Configurar o servidor Linux, proxy reverso, certificado TLS e reiniciar o serviço.",
    ),
    (
        "Viagem Lisboa",
        "Passagens de avião, hotel no centro, passeios e restaurantes para as férias.",
    ),
    (
        "Orçamento da casa",
        "Aluguel, luz, mercado e quanto guardar por mês para a reserva de emergência.",
    ),
    (
        "Remédios",
        "Tomar vitamina D pela manhã, marcar consulta com o médico e exame de sangue.",
    ),
    (
        "Horta",
        "Plantar tomate e manjericão, regar de manhã e adubar a cada quinze dias.",
    ),
    (
        "Garden plan",
        "The seeds and the soil for the spring, with water for the plants in the morning.",
    ),
    (
        "Interview",
        "The questions for the candidate, the salary and the benefits of the job.",
    ),
];

#[test]
fn finds_notes_by_meaning_and_follows_vault_changes() {
    let semantic = SemanticSearch::default();
    let dir = std::env::temp_dir().join("monomd_test_semantic");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    for (name, body) in NOTES {
        fs::write(
            dir.join(format!("{name}.md")),
            format!("# {name}\n\n{body}\n"),
        )
        .unwrap();
    }
    let index = VaultIndexState::default();
    let names = |query: &str| -> Vec<String> {
        semantic
            .search(&dir, &index, query, 3)
            .matches
            .into_iter()
            .map(|m| m.name)
            .collect()
    };
    if !semantic.search(&dir, &index, "teste", 1).available {
        return;
    }

    for (query, expected) in [
        ("sobremesa", "Bolo de chocolate"),
        ("negociação comercial", "Contrato Acme"),
        ("infraestrutura de computadores", "Nginx"),
        ("turismo no exterior", "Viagem Lisboa"),
        ("economizar dinheiro", "Orçamento da casa"),
        ("saúde", "Remédios"),
        ("jardinagem", "Horta"),
        ("flowers", "Garden plan"),
        ("hiring employees", "Interview"),
    ] {
        let found = names(query);
        assert!(
            found.iter().any(|name| name == expected),
            "{query}: {found:?}"
        );
    }
    assert!(names("   ").is_empty());

    fs::remove_file(dir.join("Horta.md")).unwrap();
    index.invalidate();
    assert!(!names("jardinagem").contains(&"Horta".to_string()));
    let _ = fs::remove_dir_all(&dir);
}
