const SMALL_WORDS = /^(In|As|To|Or|At|On|If|Be|By|The|For|And|With|When|From)$/;

/** "ReturnValue" → "Return Value", "bPrintToLog" → "Print to Log". The same as `readable` in parser/src/names.rs. */
export function readable(name: string): string {
  const words = name
    .replace(/^K2_/, '')
    .replace(/^b(?=\p{Lu})/u, '')
    .replace(/(\p{Ll})(?=\p{Lu})|(\p{Lu})(?=\p{Lu}\p{Ll})|(\p{L})(?=\d)/gu, '$& ')
    .split(/[_ ]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1));
  return words.map((word, i) => (i && SMALL_WORDS.test(word) ? word.toLowerCase() : word)).join(' ') || name;
}
