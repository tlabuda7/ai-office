// Turns model output into text that can be read aloud, and decides when a reply is long enough.
//
//   clean(raw)            strip what a voice cannot say: markdown symbols, emoji, tags, text in
//                         asterisks or brackets, role prefixes such as "Jess:". Safe on partial
//                         text while it streams: anything after an opener that is not closed yet
//                         ("*", "[", "(", "<") is held back until it closes.
//   countWords(text)      number of words
//   endsSentence(text, final)  true when the text ends on . ! or ? (while streaming, a number
//                         like "3." does not count, because "3.5" may follow)
//   shouldStop(text)      true when a streamed reply should be cut here: three full sentences,
//                         or a sentence end once past about 45 words
//   finish(text)          final tidy-up: drop a trailing half sentence if at least one full
//                         sentence came before it, and keep at most three sentences when long
//   sentences(text)       split into sentences (used by finish; handy for speaking as it streams)

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0E\uFE0F\u20E3]/gu;

export function clean(raw) {
  let s = String(raw == null ? '' : raw);
  s = s.replace(/```[\s\S]*?(```|$)/g, ' ');          // code blocks cannot be spoken
  s = s.replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' '); // a model's private thinking is not for the voice
  s = s.replace(/<[^<>]*>/g, ' ');                    // other tags such as <br>
  s = s.replace(/\*\*([^*]*)\*\*/g, '$1');            // **bold** keeps its words
  s = s.replace(/__([^_]*)__/g, '$1');
  s = s.replace(/\*[^*\n]*\*/g, ' ');                 // *stage directions* go
  s = s.replace(/\[[^\[\]\n]*\]/g, ' ');              // [brackets] go
  s = s.replace(/\([^()\n]*\)/g, ' ');                // (asides) go
  // Hold back anything after an opener that has not closed yet.
  const open = s.search(/[*\[(<]/);
  if (open !== -1) s = s.slice(0, open);
  s = s.replace(/^\s*[-•–]\s+/gm, '');                // list bullets
  if (s.includes('\n')) s = s.replace(/^\s*\d{1,2}[.)]\s+/gm, '');   // "1. " list numbers (only in a real list)
  s = s.replace(/^\s*#+\s*/gm, '');                   // headings
  s = s.replace(/[`_~#>|\\^{}\])]/g, ' ');            // stray markdown symbols and closers
  s = s.replace(EMOJI, '');
  s = s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:wout|jess|enow|assistant|ai|bot)\s*:\s*/i, '');   // "Jess: ..." prefix
  s = s.replace(/^"+|"+$/g, '');                      // a reply wrapped in quotes
  s = s.replace(/\s+([,.!?;:])/g, '$1');              // gap left before punctuation
  return s.trim();
}

export function countWords(text) {
  const m = String(text).match(/\S+/g);
  return m ? m.length : 0;
}

// While text is still streaming, "3." may be the start of "3.5", so it does not count as an end
// unless final is true.
export function endsSentence(text, final = false) {
  const s = String(text).trimEnd();
  if (!/[.!?]["']?$/.test(s)) return false;
  return final || !/\d\.$/.test(s);
}

export function sentences(text) {
  const out = [];
  // A sentence runs to . ! or ? followed by a space or the end; a dot inside "3.5" does not count.
  const re = /(?:[^.!?]|[.!?](?!["']?(?:\s|$)))*(?:[.!?]+["']?(?=\s|$)|$)/g;
  let m;
  while ((m = re.exec(String(text))) !== null) {
    if (m[0] === '') { if (re.lastIndex >= text.length) break; re.lastIndex++; continue; }
    const s = m[0].trim();
    if (s) out.push(s);
  }
  return out;
}

export function shouldStop(text) {
  if (!endsSentence(text)) return false;
  const words = countWords(text);
  if (words >= 45) return true;
  return words >= 14 && sentences(text).length >= 3;
}

export function finish(text) {
  let s = clean(text);
  if (!s) return '';
  let parts = sentences(s);
  // A reply that ran out of tokens ends mid-sentence: drop the stub if something whole precedes it.
  if (parts.length > 1 && !endsSentence(parts[parts.length - 1], true)) parts = parts.slice(0, -1);
  if (parts.length > 3 && countWords(parts.slice(0, 3).join(' ')) >= 14) parts = parts.slice(0, 3);
  s = parts.join(' ');
  // Cut a line that drifts into writing the owner's part ("User: ...").
  s = s.replace(/\s*\b(?:user|owner|human)\s*:.*$/i, '').trim();
  return s;
}
