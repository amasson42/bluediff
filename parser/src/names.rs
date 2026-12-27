//! Readable names, close to what the editor shows, made without the engine.

/// "K2_SetActorLocation" → "Set Actor Location", "bIsOpen" → "Is Open", "max_HP" → "Max HP".
pub fn readable(name: &str) -> String {
    let name = name.strip_prefix("K2_").unwrap_or(name);
    let chars: Vec<char> = name.chars().collect();
    let start = usize::from(chars.len() > 1 && chars[0] == 'b' && chars[1].is_uppercase());
    let mut out = String::with_capacity(name.len() + 8);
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
            if c.is_uppercase() && (prev.is_lowercase() || prev.is_ascii_digit() || (prev.is_uppercase() && next_is_lower)) {
                word_start = true;
            }
        }
        if word_start {
            if !out.is_empty() {
                out.push(' ');
            }
            out.extend(c.to_uppercase());
        } else {
            out.push(c);
        }
        word_start = false;
    }
    if out.is_empty() { name.to_string() } else { out }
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
            ("Open the door", "Open The Door"),
            ("bullet", "Bullet"),
            ("Vector2Add", "Vector2 Add"),
            ("_", "_"),
            ("", ""),
            ("Größe", "Größe"),
        ] {
            assert_eq!(readable(raw), shown, "{raw}");
        }
    }
}
