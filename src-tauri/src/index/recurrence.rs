use super::tasks::DUE_DATE_RE;
use crate::util::dates::{civil_from_days, days_from_civil, days_in_month, today_ymd};
use regex::Regex;
use std::sync::LazyLock;

static RECURRENCE_EMOJI_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)🔁\s*(?:(?:every|a\s+cada)\s+(\d+)\s*(days?|dias?|weeks?|semanas?|months?|m[eê]s(?:es)?|years?|anos?)|(?:every|tod[oa])\s+(day|dia|week|semana|month|m[eê]s|year|ano)|(daily|weekly|monthly|yearly|diariamente|semanalmente|mensalmente|anualmente))",
    )
    .expect("valid RECURRENCE_EMOJI_RE")
});

static RECURRENCE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\brepeat:(?:(\d+)\s*([dwmy])|(daily|weekly|monthly|yearly))")
        .expect("valid RECURRENCE_TAG_RE")
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RecurrenceUnit {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ParsedRecurrence {
    pub(super) label: String,
    pub(super) unit: RecurrenceUnit,
    pub(super) interval: u32,
}

fn unit_from_token(token: &str) -> Option<RecurrenceUnit> {
    let lower = token.trim().to_lowercase();
    if lower.starts_with("day")
        || lower.starts_with("dia")
        || lower == "daily"
        || lower == "diariamente"
        || lower == "d"
    {
        Some(RecurrenceUnit::Day)
    } else if lower.starts_with("week")
        || lower.starts_with("semana")
        || lower == "weekly"
        || lower == "semanalmente"
        || lower == "w"
    {
        Some(RecurrenceUnit::Week)
    } else if lower.starts_with("month")
        || lower.starts_with("mes")
        || lower.starts_with("mês")
        || lower == "monthly"
        || lower == "mensalmente"
        || lower == "m"
    {
        Some(RecurrenceUnit::Month)
    } else if lower.starts_with("year")
        || lower.starts_with("ano")
        || lower == "yearly"
        || lower == "anualmente"
        || lower == "y"
    {
        Some(RecurrenceUnit::Year)
    } else {
        None
    }
}

pub(super) fn parse_task_recurrence(text: &str) -> Option<ParsedRecurrence> {
    if text.contains('🔁') {
        if let Some(caps) = RECURRENCE_EMOJI_RE.captures(text) {
            let full = caps.get(0)?.as_str();
            let label = full.trim_start_matches('🔁').trim().to_string();
            if let (Some(num_m), Some(unit_m)) = (caps.get(1), caps.get(2)) {
                let interval = num_m.as_str().parse::<u32>().unwrap_or(1).clamp(1, 365);
                let unit = unit_from_token(unit_m.as_str())?;
                return Some(ParsedRecurrence {
                    label,
                    unit,
                    interval,
                });
            }
            if let Some(unit_m) = caps.get(3).or_else(|| caps.get(4)) {
                let unit = unit_from_token(unit_m.as_str())?;
                return Some(ParsedRecurrence {
                    label,
                    unit,
                    interval: 1,
                });
            }
        }
    }
    if let Some(caps) = RECURRENCE_TAG_RE.captures(text) {
        if let (Some(num_m), Some(unit_m)) = (caps.get(1), caps.get(2)) {
            let interval = num_m.as_str().parse::<u32>().unwrap_or(1).clamp(1, 365);
            let unit = unit_from_token(unit_m.as_str())?;
            let label = format!("{}{}", interval, unit_m.as_str().to_lowercase());
            return Some(ParsedRecurrence {
                label,
                unit,
                interval,
            });
        }
        if let Some(word_m) = caps.get(3) {
            let unit = unit_from_token(word_m.as_str())?;
            return Some(ParsedRecurrence {
                label: word_m.as_str().to_lowercase(),
                unit,
                interval: 1,
            });
        }
    }
    None
}

pub(super) fn advance_ymd(ymd: &str, unit: RecurrenceUnit, count: u32) -> Option<String> {
    let mut parts = ymd.split('-');
    let y = parts.next()?.parse::<i32>().ok()?;
    let m = parts.next()?.parse::<u32>().ok()?;
    let d = parts.next()?.parse::<u32>().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&m) {
        return None;
    }
    let max_d = days_in_month(y, m);
    if d == 0 || d > max_d {
        return None;
    }
    let step = count.clamp(1, 365);
    let (ny, nm, nd) = match unit {
        RecurrenceUnit::Day => civil_from_days(days_from_civil(y, m, d) + i64::from(step)),
        RecurrenceUnit::Week => civil_from_days(days_from_civil(y, m, d) + i64::from(step) * 7),
        RecurrenceUnit::Month => {
            let total_months = i64::from(y) * 12 + i64::from(m - 1) + i64::from(step);
            let ny = total_months.div_euclid(12) as i32;
            let nm = (total_months.rem_euclid(12) + 1) as u32;
            let nd = d.min(days_in_month(ny, nm));
            (ny, nm, nd)
        }
        RecurrenceUnit::Year => {
            let ny = y.saturating_add(step as i32);
            let nd = d.min(days_in_month(ny, m));
            (ny, m, nd)
        }
    };
    Some(format!("{:04}-{:02}-{:02}", ny, nm, nd))
}

pub(super) fn build_next_recurring_task_line(
    original_unchecked_line: &str,
    rec: &ParsedRecurrence,
) -> Option<String> {
    let existing_due = DUE_DATE_RE
        .captures(original_unchecked_line)
        .and_then(|c| c.get(1));
    let base_ymd = match existing_due {
        Some(m) => m.as_str().to_string(),
        None => today_ymd(),
    };
    let next_ymd = advance_ymd(&base_ymd, rec.unit, rec.interval)?;
    if let Some(m) = existing_due {
        Some(format!(
            "{}{}{}",
            &original_unchecked_line[..m.start()],
            next_ymd,
            &original_unchecked_line[m.end()..]
        ))
    } else {
        Some(format!(
            "{} 📅 {}",
            original_unchecked_line.trim_end(),
            next_ymd
        ))
    }
}
