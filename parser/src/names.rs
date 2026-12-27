//! Readable names, close to what the editor shows, made without the engine.

/// Words that the editor writes in lower case inside a name.
const SMALL_WORDS: &[&str] = &["In", "As", "To", "Or", "At", "On", "If", "Be", "By", "The", "For", "And", "With", "When", "From"];

/// "K2_SetActorLocation" → "Set Actor Location", "bPrintToLog" → "Print to Log", "Scale3D" → "Scale 3D".
/// `src/diff/names.ts` does the same for pins.
pub fn readable(name: &str) -> String {
    let name = name.strip_prefix("K2_").unwrap_or(name);
    let chars: Vec<char> = name.chars().collect();
    let start = usize::from(chars.len() > 1 && chars[0] == 'b' && chars[1].is_uppercase());
    let mut words: Vec<String> = vec![];
    let mut word_start = true;
    for i in start..chars.len() {
        let c = chars[i];
        if c == '_' || c == ' ' {
            word_start = true;
            continue;
        }
        if i > start {
            let prev = chars[i - 1];
            let next_is_lower = chars.get(i + 1).is_some_and(|n| n.is_lowercase());
            word_start |= c.is_uppercase() && (prev.is_lowercase() || (prev.is_uppercase() && next_is_lower));
            word_start |= c.is_ascii_digit() && prev.is_alphabetic();
        }
        if word_start {
            words.push(c.to_uppercase().collect());
        } else if let Some(word) = words.last_mut() {
            word.push(c);
        }
        word_start = false;
    }
    for word in words.iter_mut().skip(1) {
        if SMALL_WORDS.contains(&word.as_str()) {
            word.make_ascii_lowercase();
        }
    }
    if words.is_empty() { name.to_string() } else { words.join(" ") }
}

/// "BP_Door_C" → "BP_Door": the class generated from a Blueprint, under the name people know.
pub fn class(name: &str) -> &str {
    name.strip_suffix("_C").unwrap_or(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_words() {
        for (raw, shown) in [
            ("K2_SetActorLocation", "Set Actor Location"),
            ("PrintString", "Print String"),
            ("bIsOpen", "Is Open"),
            ("GetHUDWidget", "Get HUD Widget"),
            ("max_HP", "Max HP"),
            ("Open the door", "Open the Door"),
            ("bullet", "Bullet"),
            ("SetWorldScale3D", "Set World Scale 3D"),
            ("bPrintToLog", "Print to Log"),
            ("On_Hit", "On Hit"),
            ("PlaySound2D", "Play Sound 2D"),
            ("_", "_"),
            ("", ""),
            ("Größe", "Größe"),
        ] {
            assert_eq!(readable(raw), shown, "{raw}");
        }
    }
}
