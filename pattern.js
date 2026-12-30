// Pattern reader: turns written amigurumi rounds into a map of stitches.
//
// readPattern(text) -> {
//   parts:    [{ id, name, section, copy, copies, line, onto, chain, start, rounds, first, last, sealed }]
//   rounds:   [{ number, part, section, copy, line, colour, uses, makes, stated, available, status, mapped }]
//   stitches: [{ id, part, round, index, kind, st, loop, way, into, src }]
//   sews:     [{ part, to, edge, end, rounds, side, stitch, line }]
//   sections: [{ name, line, copies, rounds }]
//   problems: [{ level: 'error' | 'warning', line, start, end, message }]
// }
//
// A pattern is one or more pieces. A line with just a name starts a new piece,
// and "Arm, make 2" makes two parts from one set of rounds. Each part is one
// strand of yarn. Its stitches are in working order, so consecutive ids in a
// part are neighbours along the yarn. `into` lists the ids a stitch is worked
// into: one for SC and inc (the two halves of an inc share a parent), two for
// dec, none for a round that goes into a magic ring, and none for a chain.
// `kind` is sc, inc, dec, ch or sl. `st` is how tall it is: ch, sl, sc, hdc, dc
// or tr, always in US terms. `loop` is front or back when it goes into only one.
//
// A piece can start from a chain, worked along one side and back along the
// other. "Join Leg 1 and Leg 2 with ch 3" puts one between two pieces. Those
// chains are the first `chain` stitches of the part, in a round of their own
// (`start`, which isn't in the part's `rounds`). `way` is the direction a stitch
// into them was going: -1 towards the first chain, 1 away from it.
//
// "Join Leg 1 and Leg 2" starts a part on the last rounds of others (`onto`),
// so they become one fabric. "Sew Arm to Body" fixes finished parts together.
// A piece's map stops at its first round that can't be worked; every round
// after it is still read and checked.

// Yarn colours that can be named in a pattern. Any #rrggbb works too.
export const COLOURS = {
  white: '#f7f4ee', cream: '#f3e3c3', yellow: '#f6cf3a', mustard: '#d59a1c', orange: '#ee7f2d', peach: '#f8b797',
  red: '#c92a35', pink: '#f08fae', purple: '#7d4ea3', lilac: '#bfa2db', navy: '#24386b', blue: '#3167c9',
  'light blue': '#8fc1e8', teal: '#1f8a8a', mint: '#9fdcc0', green: '#3f9147', brown: '#76482c', beige: '#d2b48c',
  grey: '#8d9096', black: '#2a272b',
};
const COLOUR_LINE = /^\s*(?:(?:yarn\s+)?colou?r\s*[:=]?|change\s+(?:colou?r\s+)?to|(?:switch|join)\s+(?:to|with)?|with)\s+(.*?)\s*(?:yarn)?\s*[.:]?\s*$/i;

export const MAX_STITCHES = 20000;
const MAX_DEPTH = 20;

// What each name means: [kind, stitch]. The US and UK use some of the same names
// for different stitches.
const BOTH = {
  sc: ['sc', 'sc'], hdc: ['sc', 'hdc'], inc: ['inc', 'sc'], increase: ['inc', 'sc'], dec: ['dec', 'sc'], decrease: ['dec', 'sc'], invdec: ['dec', 'sc'],
  ch: ['ch', 'ch'], chs: ['ch', 'ch'], chain: ['ch', 'ch'], chains: ['ch', 'ch'], sl: ['sl', 'sl'], slst: ['sl', 'sl'], ss: ['sl', 'sl'], slip: ['sl', 'sl'],
  skip: ['skip', null], sk: ['skip', null], miss: ['skip', null],
};
const US = { ...BOTH, dc: ['sc', 'dc'], tr: ['sc', 'tr'] };
const UK = { ...BOTH, dc: ['sc', 'sc'], htr: ['sc', 'hdc'], tr: ['sc', 'dc'], dtr: ['sc', 'tr'] };
const KNOWN = 'So far I know SC, HDC, DC, TR, inc, dec, ch, sl st and skip.';
const UNSUPPORTED = { dtr: 'double treble', htr: 'half treble', fo: 'fasten off', turn: 'turning to work back the other way' };
const lookUp = (word, names) => {
  const tog = /^([a-z]+)([2-6])tog$/.exec(word);
  if (tog && Object.hasOwn(names, tog[1]) && names[tog[1]][0] === 'sc') return { kind: 'dec', st: names[tog[1]][1], together: Number(tog[2]) };
  return Object.hasOwn(names, word) ? { kind: names[word][0], st: names[word][1], together: 2 } : null;
};
const isStitch = (word) => !!(lookUp(word, UK) ?? lookUp(word, US)) || Object.hasOwn(UNSUPPORTED, word);
// "dc" is the UK name for SC, unless the pattern also has stitches only the US calls that.
function termsOf(text) {
  const said = /^\s*(?:in\s+)?(us|uk)\s+(?:crochet\s+)?(?:terms|terminology)/im.exec(text);
  if (said) return said[1].toLowerCase();
  const has = (w) => new RegExp(`(?<![a-z])(?:${w})(?:\\dtog)?(?![a-z])`, 'i').test(text.replace(/(#|\/\/).*$/gm, ''));
  return !has('sc|hdc') && has('dc|htr|dtr') ? 'uk' : 'us';
}

class PatternError extends Error {
  constructor(message, start, end) { super(message); this.start = start; this.end = end; }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`;

function tokenize(s, from) {
  const out = [];
  const re = /\s+|(\d+)|([a-z][a-z0-9]*)|([[\](),*×.;:])|(.)/giy;
  re.lastIndex = from;
  for (let m; re.lastIndex < s.length && (m = re.exec(s));) {
    const start = m.index, end = re.lastIndex;
    if (m[1]) out.push({ t: 'num', v: Number(m[1]), start, end });
    else if (m[2]) {
      // "x6" is a repeat, not a stitch name.
      const rep = /^x(\d+)$/i.exec(m[2]);
      if (rep) out.push({ t: 'x', start, end: start + 1 }, { t: 'num', v: Number(rep[1]), start: start + 1, end });
      else if (/^(?:ch|sl|sk|skip)\d+$/i.test(m[2])) { // "ch3"
        const [, w, n] = /^([a-z]+)(\d+)$/i.exec(m[2]);
        out.push({ t: 'word', v: w.toLowerCase(), raw: w, start, end: start + w.length }, { t: 'num', v: Number(n), start: start + w.length, end });
      } else if (/^x$/i.test(m[2])) out.push({ t: 'x', start, end });
      else out.push({ t: 'word', v: m[2].toLowerCase(), raw: m[2], start, end });
    } else if (m[3]) out.push({ t: '*×'.includes(m[3]) ? 'x' : '.;:'.includes(m[3]) ? ',' : m[3], start, end });
    else if (m[4]) throw new PatternError(`I don't know what "${m[4]}" means here.`, start, end);
  }
  return out;
}

// Reads one round's instructions into a tree of stitches and groups.
// Words that say where to go, which the order of the stitches already shows, are
// blanked out first, so that everything else keeps its place in the line.
const SLIP = String.raw`(?:sl(?:ip)?\s*st(?:itch)?|slst|ss)`;
const TO_JOIN = new RegExp(String.raw`(?:join\s+(?:round\s+|rnd\s+)?(?:with|using)\s+(?:a\s+|1\s+)?${SLIP}(?:\s+(?:in|into|to)\s+(?:the\s+)?(?:first|1st|top|beginning)\b[^,.;([]*)?|(?<![a-z\d])(?:1\s*)?${SLIP}\s+(?:to\s+(?:join|close)\b|(?:in|into|to)\s+(?:the\s+)?(?:first|1st|top|beginning)\b)[^,.;([]*)`, 'gi');
const FROM_HOOK = /(?:(?:start(?:ing)?|begin(?:ning)?|working|work)\s+)?(?:(?:in|into|from|at|with)\s+)?(?:the\s+)?(\d+|second|third|fourth)(?:nd|rd|th)?\s+(?:chain|ch|stitch|st)\s+from\s+(?:the\s+)?hook/gi;
const OTHER_SIDE = /(?:(?:now|then|continue|continuing|working|work|rotate|turn)\s+(?:and\s+(?:work|continue)\s+)?)*(?:(?:on|along|down|up|in|into|to)\s+)?(?:the\s+)?(?:other|opposite)\s+side(?:\s+of\s+(?:the\s+)?(?:foundation\s+|starting\s+)?(?:chain|ch))?/gi;

function parseRound(line, from, terms = 'us') {
  let hook = null, joined = null;
  const blank = (m) => ' '.repeat(m.length);
  const space = /\bch(?:ain)?s?\s*-?\s*\d*\s*-?\s*(?:sp|space|loop)s?\b/i.exec(line.slice(from));
  if (space) throw new PatternError("Working into a chain space isn't supported yet. Work into the chains one by one instead, like 3SC over 3 chains.", from + space.index, from + space.index + space[0].length);
  const s = line.slice(0, from) + line.slice(from).replace(/\bch-(?=\d)/gi, 'ch ').replace(/\b(hdc|dc|sc|tr|htr)-(?=(?:inc|dec)\b)/gi, '$1 ')
    .replace(FROM_HOOK, (m, n) => { hook = { second: 2, third: 3, fourth: 4 }[n.toLowerCase()] ?? Number(n); return blank(m); })
    .replace(OTHER_SIDE, blank)
    .replace(TO_JOIN, (m, at) => { joined ??= { start: from + at, end: from + at + m.trimEnd().length }; return blank(m); })
    .replace(/(?:,|\band\b)?\s*(?:fasten\s+off|(?<![a-z])f\.?o\.?(?![a-z])).*$/i, blank);
  const toks = tokenize(s, from), names = terms === 'uk' ? UK : US;
  let i = 0;
  let stated = null, ring = false, uk = null, vague = null;
  const peek = (k = 0) => toks[i + k];

  // A closing "(30)" or "[30]", with or without "sts", is the stitch count.
  const tail = /[[(]\s*(\d+)\s*(?:sts?|stitch(?:es)?|sc|hdc|dc|tr|htr)?\s*[\])]\s*\.?\s*$/i.exec(s);
  if (tail && tail.index >= from && !(/^\D*\d+\s*(h?dc|sc|h?tr)/i.test(tail[0]) && tail.index === from)) {
    stated = { value: Number(tail[1]), start: tail.index, end: tail.index + tail[0].trimEnd().length };
    while (toks.length && toks.at(-1).start >= tail.index) toks.pop();
  }

  function repeat(node) {
    if (peek()?.t !== 'x') return node;
    const x = toks[i++];
    const n = peek();
    if (n?.t !== 'num') throw new PatternError('A repeat needs a number after it, like x6.', x.start, x.end);
    i++;
    if (n.v < 1) throw new PatternError('A repeat has to be at least 1.', n.start, n.end);
    return { ...node, times: node.times * n.v, end: n.end };
  }

  // "BLO", "in the back loops only", "(FLO)". Says which, and how many words it took.
  function loopAt(k) {
    const open = peek(k)?.t === '(' || peek(k)?.t === '[' ? k++ : -1;
    while (/^(in|into|through|thru|working|work|the)$/.test(peek(k)?.v ?? '')) k++;
    let loop = { blo: 'back', bl: 'back', flo: 'front', fl: 'front' }[peek(k)?.v];
    if (loop) k++;
    else if (/^(back|front|both)$/.test(peek(k)?.v ?? '') && /^loops?$/.test(peek(k + 1)?.v ?? '')) { loop = peek(k).v; k += 2; if (peek(k)?.v === 'only') k++; } else return null;
    if (open >= 0 && !/^[\])]$/.test(peek(k++)?.t ?? '')) return null;
    return { loop, next: k, bracket: open >= 0 };
  }
  const inLoop = (node, loop) => (node.items ? { ...node, items: node.items.map((n) => inLoop(n, loop)) } : { ...node, loop: node.loop ?? loop });

  function list(close, open, depth) {
    let items = [], rest = null; // rest: the loop for everything from here on
    for (;;) {
      while (peek()?.t === ',') i++;
      const tok = peek();
      if (!tok) {
        if (close) throw new PatternError('This bracket is never closed.', open.start, open.end);
        return items;
      }
      if (tok.t === ']' || tok.t === ')') {
        if (tok.t !== close) throw new PatternError(close ? `This should be "${close}" to match the opening bracket.` : 'This bracket was never opened.', tok.start, tok.end);
        i++;
        return items;
      }
      const only = loopAt(0);
      if (only) {
        const { start } = tok, end = toks[i + only.next - 1].end, after = peek(only.next)?.t;
        i += only.next;
        if (!after && items.length) { items = items.map((n) => inLoop(n, only.loop)); continue; } // "..., in BLO" at the end
        if (!after || after === ',' || only.bracket) { rest = only.loop; continue; } // "BLO: ..."
        if (after === ']' || after === ')') throw new PatternError('Which stitches go in this loop? Put it before them, like BLO 6SC.', start, end);
        items.push(...item(depth).map((n) => inLoop(n, only.loop)));
        if (!depth && items.length === 1 && toks.slice(i).some((q) => q.t === 'word')) vague = { start, end };
        continue;
      }
      let got = item(depth);
      const post = got.length && loopAt(0);
      if (post) { i += post.next; got = got.map((n) => inLoop(n, post.loop)); }
      items.push(...(rest ? got.map((n) => inLoop(n, rest)) : got));
    }
  }

  function item(depth) {
    const tok = toks[i++];
    if (tok.t === '[' || tok.t === '(') {
      if (depth >= MAX_DEPTH) throw new PatternError('These brackets are nested too deeply.', tok.start, tok.end);
      const items = list(tok.t === '[' ? ']' : ')', tok, depth + 1);
      if (!items.length) throw new PatternError('These brackets are empty.', tok.start, toks[i - 1].end);
      return [repeat({ items, times: 1, start: tok.start, end: toks[i - 1].end })];
    }
    if (tok.t === 'x') throw new PatternError('A repeat has to follow a stitch or a bracket, like [2SC, 1inc]x6.', tok.start, tok.end);
    let count = 1, word = tok, start = tok.start;
    if (tok.t === 'num') {
      count = tok.v; word = toks[i++];
      if (word?.t !== 'word') throw new PatternError(`${tok.v} of what? Put a stitch after the number, like ${tok.v}SC.`, tok.start, tok.end);
      if (count < 1) throw new PatternError('A stitch count has to be at least 1.', tok.start, tok.end);
    }
    if (word.v === 'mr' || word.v === 'mc') return magicRing(word);
    if (word.v === 'magic' && /^(ring|circle|loop)$/.test(peek()?.v ?? '')) { i++; return magicRing(word); }
    if (word.v === 'in' && ring === false && i >= 2) {
      // "6SC in MR", "6SC in a magic ring"
      let k = 0;
      while (/^(a|the|magic)$/.test(peek(k)?.v ?? '')) k++;
      if (/^(mr|mc|ring|circle|loop)$/.test(peek(k)?.v ?? '')) { i += k + 1; ring = true; return []; }
    }
    if (/^(around|each|every|in)$/.test(word.v)) throw new PatternError(`"${word.raw}" isn't supported yet. Write the number of stitches instead, like 12SC.`, word.start, word.end);
    const is = lookUp(word.v, names);
    if (!is) {
      const known = Object.hasOwn(UNSUPPORTED, word.v) ? UNSUPPORTED[word.v] : null;
      throw new PatternError(word.v === 'turn' ? 'Turning to work flat rows isn\'t supported yet. Pieces are worked in rounds.'
        : known ? `${word.raw} (${known}) isn't supported yet. ${KNOWN}` : `I don't know the stitch "${word.raw}". ${KNOWN}`, word.start, word.end);
    }
    let { kind, st } = is, end = word.end;
    if (terms === 'uk' && (/^(dc|htr|tr|dtr)/.test(word.v))) uk ??= { ...word, st };
    if (kind === 'sl' && /^(st|sts|stitch|stitches)$/.test(peek()?.v ?? '')) end = toks[i++].end;
    // "ch 3", "skip 2", "skip the next 2 stitches", "sl st 4"
    if (tok === word && (kind === 'ch' || kind === 'skip' || kind === 'sl')) {
      if (kind === 'skip') while (/^(the|next)$/.test(peek()?.v ?? '')) i++;
      const n = peek()?.t === 'num' && !(peek(1)?.t === 'word' && isStitch(peek(1).v) && kind !== 'ch') ? toks[i++] : null;
      if (n) {
        if (n.v < 1) throw new PatternError('A stitch count has to be at least 1.', n.start, n.end);
        count = n.v; end = n.end;
      }
      if (kind !== 'sl' && /^(sts?|stitch(es)?)$/.test(peek()?.v ?? '')) end = toks[i++].end;
    }
    if (kind === 'ch') return [repeat({ kind, st, uses: 0, makes: 1, loop: 'both', times: count, start, end })];
    if (kind === 'skip') return [repeat({ kind, st, uses: 1, makes: 0, loop: 'both', times: count, start, end })];
    // "HDC inc" is an increase made of HDC.
    if (kind === 'sc' && (word.v !== 'sc' || line[word.end] === '-') && /^(inc|dec|increase|decrease)$/.test(peek()?.v ?? '')) { const w = toks[i++]; kind = lookUp(w.v, names).kind; end = w.end; }
    let uses = kind === 'dec' ? is.together : 1, makes = kind === 'inc' ? 2 : 1;
    // "3SC in last ch", "2HDC in next st", "SC in next 4 sts", "2SC in each of next 3 sts"
    const at = placeAt();
    if (at) {
      i += at.next; end = toks[i - 1].end;
      if (at.each && !at.many) throw new PatternError(`"each" needs a number of stitches. Write it instead, like 12SC.`, start, end);
      const one = kind === 'sc' || kind === 'sl';
      if (one && (at.each || at.many === 1) && count > 1) {
        if (kind === 'sl') throw new PatternError("Slip stitches can't share a stitch yet.", start, end);
        kind = 'inc'; makes = count; count = at.many;
      } else if (count === 1) count = at.many;
      else if (at.many !== 1 && at.many !== count) throw new PatternError(`Do you mean ${count} in each of those ${at.many} stitches? Then write "in each of the next ${at.many}".`, start, end);
    }
    return [repeat({ kind, st, uses, makes, times: count, start, end })];
  }

  function placeAt() {
    let k = 0, each = false, many = null, said = false;
    if (!/^(in|into)$/.test(peek(k)?.v ?? '')) return null;
    for (k++; ; k++) {
      const v = peek(k)?.v;
      if (/^(the|of|a|all)$/.test(v)) continue;
      if (v === 'each') { each = said = true; continue; }
      if (/^(next|last|first|same|following|one)$/.test(v)) { said = true; continue; }
      if (peek(k)?.t === 'num' && many === null) { many = v; continue; }
      break;
    }
    if (/^(chs?|chains?|sts?|stitch(es)?)$/.test(peek(k)?.v ?? '')) k++; else if (!said || (many === null && !each)) return null;
    if (many !== null && many < 1) return null;
    return { each, many: many ?? (each ? null : 1), next: k };
  }

  function magicRing(word) {
    ring = true;
    // "MR 6" means six SC into the ring.
    if (peek()?.t === 'num' && peek(1)?.t !== 'word') {
      const n = toks[i++];
      if (n.v < 1) throw new PatternError('A stitch count has to be at least 1.', n.start, n.end);
      return [{ kind: 'sc', st: 'sc', uses: 1, makes: 1, times: n.v, start: word.start, end: n.end }];
    }
    return [];
  }

  const items = list(null, null, 0);
  if (!items.length) throw new PatternError(ring ? 'How many stitches go into the ring? Try MR 6SC.' : 'This round has no stitches.', from, s.trimEnd().length);
  return { items, stated, ring, uk, vague, hook, joined };
}

const total = (items, what) => items.reduce((n, it) => n + it.times * (it.items ? total(it.items, what) : what(it)), 0);

function* expand(items) {
  for (const it of items) for (let k = 0; k < it.times; k++) {
    if (it.items) yield* expand(it.items); else yield it;
  }
}

const HEADER = /^\s*(?:rounds?|rnds?|rows?|r)\s*\.?\s*(\d+)(?:\s*(?:-|–|—|to)\s*(?:r(?:ounds?|nds?)?\s*)?(\d+))?\s*(?:[:.)\-–—]\s*|\s+)|^\s*(\d+)(?:\s*(?:-|–|—)\s*(\d+))?\s*[:.)]\s*/i;


// Lines that are instructions to a person, with nothing to map.
const NOTE = /^\s*(?:fasten\s+off|f\.?o\.?\b|stuff|cut\b|leave\b|weave\b|finish|close\b|assembly|making\s+up|repeat\s+for|continue\b|don'?t\b|do\s+not\b|turn\b|insert\b|add\b|attach\s+eyes)/i;
const TITLE = /^\s*([a-z][a-z' -]*?(?:\s+\d+)?)\s*(?:[,:(–—-]*\s*(?:(?:make|x|×)\s*(\d+)|(\d+)\s*x)\s*\)?)?\s*[:.]?\s*$/i;
const NOT_A_NAME = /^(?:x\d*|in|around|each|every|a|the|mr|mc|magic|st|sts|stitch|stitches|sew|join|r|rnds?|rounds?|rows?)$/i;
const SIDES = { left: [-1, 0], right: [1, 0], front: [0, 1], back: [0, -1] };

const singular = (w) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
// "The Arms" and "arm" are the same name.
const plain = (name) => name.toLowerCase().trim().replace(/^(?:(?:the|both|all|each|two|three|four)\s+)+/, '').replace(/\s+/g, ' ').split(' ').map(singular).join(' ');
const base = (name) => plain(name).replace(/ \d+$/, '');

function title(s) {
  const m = TITLE.exec(s);
  if (!m || m[1].length > 40) return null;
  const word = m[1].toLowerCase().split(/[\s']/)[0];
  if (NOT_A_NAME.test(word) || (word !== 'chain' && isStitch(word)) || /^(?:blo|flo)$/.test(word) || /^chains?\s+\d+$/i.test(m[1].trim())) return null;
  return { name: m[1].trim(), copies: Number(m[2] ?? m[3] ?? 1) };
}

export function readPattern(text) {
  const terms = termsOf(text);
  let toldJoined = false;
  const rounds = [], stitches = [], problems = [], parts = [], sections = [], sewLines = [];
  let wholeColour = null; // set before the first piece is named, so it is for all of them
  let sec = null;
  const report = (level, line, start, end, message) => problems.push({ level, line, start, end, message });

  function begin(name, copies, line) {
    finish();
    sec = {
      name, copies, line, onto: [], firstRound: rounds.length, firstStitch: stitches.length,
      previous: null,   // ids made by the round before
      available: null,  // how many there are, or null if unknown
      building: true, expected: 1, colour: wholeColour,
      begun: 0,         // rounds read so far, without the chain it starts from
      base: null,       // that chain: { n, turn, round, src }
      joined: false,    // the round before was closed with a slip stitch
    };
    sections.push(sec);
  }

  // Makes the parts for the piece just read, once for each copy of it.
  function finish() {
    if (!sec) return;
    const { firstRound: r0, firstStitch: s0, copies } = sec, section = sections.length - 1;
    const rs = rounds.slice(r0), ss = stitches.slice(s0);
    if (!rs.length && sec.name) report('warning', sec.line, 0, 999, `"${sec.name}" has no rounds, so I've read it as an empty piece. If you meant a stitch, ${KNOWN[0].toLowerCase()}${KNOWN.slice(1)}`);
    sec.rounds = [];
    for (let copy = 0; copy < copies && rs.length; copy++) {
      const dr = copy * rs.length, ds = copy * ss.length, id = parts.length;
      if (copy) {
        rounds.push(...rs.map((r) => ({ ...r, copy })));
        for (const s of ss) stitches.push({ ...s, id: s.id + ds, round: s.round + dr, into: s.into.map((p) => p + ds) });
      }
      rs.forEach((_, k) => { rounds[r0 + dr + k].part = id; });
      for (let k = 0; k < ss.length; k++) stitches[s0 + ds + k].part = id;
      if (!copy) sec.rounds = rs.map((_, k) => r0 + k);
      parts.push({
        id, name: sec.name, section, copy, copies, line: sec.line, onto: sec.onto, sealed: false, used: false,
        chain: sec.base?.made ? sec.base.n : 0, start: sec.base?.made ? r0 + dr : null,
        rounds: rs.map((_, k) => r0 + dr + k).filter((k) => rounds[k].mapped && !rounds[k].chain), first: s0 + ds, last: s0 + ds + ss.length - 1,
      });
    }
    for (const p of sec.onto) if (ss.length) parts[p].used = true;
    number();
    sec = null;
  }
  // Parts that share a name are numbered: Arm 1, Arm 2.
  function number() {
    const all = new Map();
    for (const p of parts) { const k = plain(sections[p.section].name); all.set(k, [...(all.get(k) ?? []), p]); }
    for (const list of all.values()) list.forEach((p, i) => { const { name } = sections[p.section]; p.name = list.length > 1 && name ? `${name.replace(/([^s])s$/i, '$1')} ${i + 1}` : name; });
  }
  const find = (name) => {
    const want = plain(name), exact = parts.filter((p) => p.name && plain(p.name) === want);
    return exact.length ? exact : parts.filter((p) => p.name && (plain(sections[p.section].name) === want || base(p.name) === want));
  };
  const known = () => {
    const names = [...new Set(parts.map((p) => p.name).filter(Boolean))];
    return names.length ? ` The pieces so far are ${names.join(', ')}.` : ' Name a piece by putting its name on a line of its own.';
  };
  const list = (s) => s.split(/\s*(?:,|&|\+|\band\b|\bto\b)\s*/i).filter(Boolean);

  // Notes a chain that the next round is worked into. Its stitches are only made
  // once that round works, since a chain alone has no shape.
  function lay(n, line, start, end, number, more = {}) {
    sec.base = { n, turn: 1, src: { line, start, end }, round: rounds.length, made: false, ...more };
    rounds.push({ number, section: sections.length - 1, copy: 0, line, colour: sec.colour, uses: 0, makes: n, stated: null, available: 0, status: 'ok', mapped: false, chain: true });
  }

  function join(names, line, end, chains = 0) {
    const bad = (m) => { report('error', line, 0, end, m); if (sec) sec.building = false; };
    if (!sec || rounds.length > sec.firstRound) return bad('Start a new piece first. Put its name on the line above, such as Body, then join the others, then write its rounds.');
    if (sec.copies > 1) return bad(`"${sec.name}" is made ${sec.copies} times, but the pieces it joins can only be used once.`);
    const got = [];
    for (const name of list(names)) {
      const hit = find(name);
      if (!hit.length) return bad(`I can't find a piece called "${name}" above this line.${known()}`);
      got.push(...hit);
    }
    for (const p of got) {
      if (p.used || sec.onto.includes(p.id) || got.indexOf(p) !== got.lastIndexOf(p)) return bad(`${p.name} is already joined.`);
      if (p.last < p.first || !rounds[p.rounds.at(-1)] || rounds[p.rounds.at(-1) + 1]?.part === p.id) return bad(`${p.name} has a round that doesn't work yet, so nothing can be joined to it.`);
    }
    sec.onto.push(...got.map((p) => p.id));
    sec.previous = sec.onto.flatMap((id) => { const p = parts[id], r = p.rounds.at(-1), ids = []; for (let k = p.first; k <= p.last; k++) if (stitches[k].round === r) ids.push(k); return ids; });
    sec.available = sec.previous.length;
    if (chains) {
      if (sec.onto.length !== 2) return bad(`A chain can go between two pieces, but this joins ${sec.onto.length}. For more, put the chains in the first round, like 12SC, ch 3, 12SC, ch 3.`);
      if (chains > 200) return bad("That's a longer chain than I can handle.");
      const [a, b] = sec.onto.map((id) => sec.previous.filter((k) => stitches[k].part === id));
      sec.ends = [a, b];
      sec.available += 2 * chains;
      lay(chains, line, 0, end, 0, { between: true });
    }
  }

  text.split(/\r?\n/).forEach((raw, line) => {
    const s = raw.replace(/(#|\/\/).*$/, ''), width = s.trimEnd().length;
    const sew = /^\s*sew\s+(.*\S)/i.exec(s);
    if (sew) return void sewLines.push({ line, end: width, said: sew[1] });
    if (/^\s*(?:in\s+)?(?:us|uk)\s+(?:crochet\s+)?(?:terms|terminology)\b/i.test(s)) return;
    const links = /^(\s*(?:join|crochet)\b.*?)(?:,?\s+(?:with|using)\s+(?:a\s+)?(?:ch(?:ains?)?(?:\s+of)?\s*-?\s*(\d+)|(\d+)\s*ch(?:ains?|s)?)|,?\s+ch(?:ain)?\s*(\d+))(?:\s+(?:in\s+)?between(?:\s+them)?)?\s*[:.]?\s*$/i.exec(s);
    if (links) { const name = links[1].replace(/^\s*(?:join|crochet)\s*:?\s*/i, '').replace(/\s+together\s*$/i, ''); return join(name, line, width, Number(links[2] ?? links[3] ?? links[4])); }
    const joins = /^\s*(?:join|crochet)\s*:?\s+(?!with\b|to\b)(.*?)(?:\s+together)?\s*[:.]?\s*$/i.exec(s);
    if (joins && !Object.hasOwn(COLOURS, joins[1].toLowerCase())) return join(joins[1], line, width);
    const change = COLOUR_LINE.exec(raw);
    if (change) {
      const said = change[1].toLowerCase().replace(/\s+/g, ' ').replace('gray', 'grey'), at = raw.length - raw.trimStart().length;
      const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(said) ? (said.length === 4 ? '#' + [...said.slice(1)].map((c) => c + c).join('') : said) : null;
      if (hex || Object.hasOwn(COLOURS, said)) { const c = hex ?? COLOURS[said]; if (sec) sec.colour = c; else wholeColour = c; }
      else report('warning', line, at, raw.trimEnd().length, `I don't know the colour "${change[1]}". Try ${Object.keys(COLOURS).slice(0, 8).join(', ')}, or a code like #e87ba4.`);
      return;
    }
    if (!s.trim() || NOTE.test(s)) return;
    const head = HEADER.exec(s) ?? /^\s*(?:foundation|starting|start|base)(?:\s+ch(?:ain)?)?\s*[:,\-–]\s*(?=ch)/i.exec(s), named = head ? null : title(s);
    if (named) {
      if (named.copies < 1 || named.copies > 50) { report('error', line, 0, width, 'A piece can be made between 1 and 50 times.'); named.copies = 1; }
      return begin(named.name, named.copies, line);
    }
    if (!sec) begin('', 1, line);
    readRound(s, line, head);
  });
  finish();
  sections.forEach((s) => { s.rounds ??= []; });
  problems.forEach((p) => { if (p.end === 999) p.end = (text.split(/\r?\n/)[p.line] ?? '').length; });
  const sews = readSews();
  problems.sort((a, b) => a.line - b.line);
  return { parts, rounds, stitches, sews, sections: sections.map(({ name, line, copies, rounds: r, onto }) => ({ name, line, copies, rounds: r, onto })), problems };

  function readRound(s, line, head) {
    const from = head ? head[0].length : s.length - s.trimStart().length;
    const isStart = !sec.begun;
    const first = head && (head[1] ?? head[3]) ? Number(head[1] ?? head[3]) : sec.expected;
    const lastText = head && (head[2] ?? head[4]);
    const last = lastText ? Number(lastText) : first;
    // A piece that carries on from others may carry on their numbering too.
    if (first !== sec.expected && !(isStart && sec.onto.length)) report('warning', line, 0, from, `This is labelled round ${first}, but it comes where round ${sec.expected} should be.`);
    if (last < first || last - first > 500) {
      report('error', line, 0, from, `Rounds ${first} to ${last} isn't a range I can use.`);
      sec.building = false; sec.available = null; sec.expected = first + 1;
      return;
    }
    const { colour } = sec, section = sections.length - 1, tag = { section, copy: 0, line, colour };

    let parsed;
    try { parsed = parseRound(s, from, terms); } catch (e) {
      if (!(e instanceof PatternError)) throw e;
      report('error', line, e.start, e.end, e.message);
      for (let n = first; n <= last; n++) rounds.push({ number: n, ...tag, uses: null, makes: null, stated: null, available: sec.available, status: 'error', mapped: false });
      sec.building = false; sec.available = null; sec.expected = last + 1; sec.begun++;
      return;
    }

    const { items, stated, ring, uk, vague, hook, joined } = parsed;
    if (uk) report('warning', line, uk.start, uk.end, /^dc/.test(uk.v) ? `Reading ${uk.raw} the UK way, where dc is the same stitch as SC. If it's in US terms, put "US terms" on a line at the top.` : `Reading ${uk.raw} the UK way, where it's the same stitch as a US ${uk.st.toUpperCase()}.`);
    if (vague) report('warning', line, vague.start, vague.end, `I've used ${s.slice(vague.start, vague.end)} for only the stitches right after it. For the whole round, put a colon after it, like BLO: 24SC.`);
    const lead = items[0].kind === 'ch' ? items[0] : null;
    let dropped = joined;
    if (lead && isStart && !sec.base && !sec.onto.length && !ring) {
      // The chain a piece starts from, alone or with its first round.
      if (lead.times > 200) { report('error', line, lead.start, lead.end, "That's a longer chain than I can handle."); sec.building = false; }
      if (joined) { report('error', line, joined.start, joined.end, "Joining a chain into a ring isn't supported yet. Start with a magic ring, or work round both sides of a chain."); sec.building = false; }
      const alone = items.length === 1;
      lay(lead.times, line, lead.start, lead.end, alone && head && (head[1] ?? head[3]) ? first : 0);
      if (hook) sec.base.turn = hook - 1;
      if (alone) { sec.expected = head && (head[1] ?? head[3]) ? first + 1 : 1; return; }
      items.shift();
    } else if (lead && lead.times <= 4 && items.length > 1 && (ring || joined || sec.joined)) { items.shift(); dropped ??= lead; }
    if (dropped && !toldJoined) { toldJoined = true; report('warning', line, dropped.start, dropped.end, "I work every round as a spiral, so I've left out the slip stitch and chain that close each round."); }
    sec.joined = !!joined;
    if (hook && sec.base && isStart) sec.base.turn = hook - 1;
    const { base } = sec, along = base && isStart && !base.between ? base.n - base.turn : 0; // chains to work into
    if (along) sec.available = 2 * along - 1;
    const made = total(items, (it) => it.makes), worked = total(items, (it) => it.uses), chains = total(items, (it) => (it.kind === 'ch' ? 1 : 0));

    for (let number = first; number <= last; number++) {
      const isFirst = !sec.begun && !sec.onto.length && !base, { available } = sec, into_ = !sec.begun && base;
      const round = { number, ...tag, uses: isFirst ? 0 : worked, makes: made, stated: stated?.value ?? null, available: isFirst ? 0 : available, status: 'ok' };
      const fail = (message, start = from, end = s.trimEnd().length) => { report('error', line, start, end, message); round.status = 'error'; };
      const count = sec.firstStitch + (stitches.length - sec.firstStitch + made + (into_ ? base.n : 0)) * sec.copies;

      if (count > MAX_STITCHES || !Number.isSafeInteger(made)) {
        fail(`That's more than ${MAX_STITCHES.toLocaleString('en-GB')} stitches, which is the most I can handle.`);
      } else if (isFirst && [...expand(items)].some((it) => it.kind === 'dec')) {
        fail("The first round goes into the magic ring, so there's nothing to decrease yet.");
      } else if (isFirst && [...expand(items)].some((it) => it.kind === 'skip')) {
        fail("The first round goes into the magic ring, so there's nothing to skip yet.");
      } else if (!made) {
        fail('This round only skips stitches, so it makes nothing.');
      } else if (made === chains) {
        fail('This round is only chains, so nothing holds it on.');
      } else if (into_ && along > 1 && worked !== available) {
        fail(`Going round both sides of this chain takes ${available} stitches to work into: ${along} along one side, with the last chain at the end, then ${along - 1} back along the other. This round works into ${worked}.${worked === along ? " Flat rows aren't supported yet." : ''}`);
      } else if (into_ && !base.between && along < 2) {
        fail(`A chain of ${base.n} is too short to work round. Start with at least ${base.turn + 2}.`);
      } else if (!isFirst && ring) {
        fail(into_ && !base.between ? 'This piece starts from a chain, so it has no magic ring.' : sec.onto.length ? 'This piece starts on the ones it joins, so it has no magic ring.' : 'Only the first round can start with a magic ring. To start another piece, put its name on a line above.');
      } else if (!isFirst && available !== null && worked !== available) {
        const gap = Math.abs(worked - available), where = into_ ? 'the joined pieces and both sides of the chain have' : sec.onto.length && !sec.begun ? (sec.onto.length > 1 ? 'the joined pieces have' : 'the joined piece has') : 'the round before has';
        fail(worked > available
          ? `This round needs ${plural(worked, 'stitch')} to work into, but ${where} ${available}. That's ${gap} too many.`
          : `This round only works into ${worked} of the ${available} stitches ${where === 'the round before has' ? 'in the round before' : `that ${where}`}, leaving ${gap} unworked. If you mean to leave ${gap === 1 ? 'it' : 'them'}, write "skip ${gap}" where the gap goes.`);
      }
      if (stated && stated.value !== made && round.status === 'ok') {
        const hint = chains && stated.value === made - chains ? ` That counts its ${plural(chains, 'chain')} too.` : !isFirst && stated.value === worked ? ` ${stated.value} is how many it works into.` : '';
        report('warning', line, stated.start, stated.end, `The count says ${stated.value}, but this round makes ${plural(made, 'stitch')}.${hint}`);
        round.status = 'warning';
      }

      if (round.status === 'error') sec.building = false;
      if (sec.building) {
        const made_ = [];
        let at = 0, ways = [];
        if (into_) {
          const c = stitches.length, up = Array.from({ length: base.between ? base.n : along }, (_, k) => c + k), down = [...up].reverse();
          for (let k = 0; k < base.n; k++) stitches.push({ id: c + k, round: base.round, index: k, kind: 'ch', st: 'ch', loop: null, way: 0, into: [], src: base.src });
          // Between two pieces, the chain runs from the end of the second to the start of the first.
          if (base.between) { const [a, b] = sec.ends; sec.previous = [...a, ...down, ...b, ...up]; ways = [...a.map(() => 0), ...down.map(() => -1), ...b.map(() => 0), ...up.map(() => 1)]; }
          else { sec.previous = [...down, ...up.slice(1)]; ways = [...down.map(() => -1), ...up.slice(1).map(() => 1)]; }
          base.made = true; rounds[base.round].mapped = true;
        }
        for (const it of expand(items)) {
          const into = isFirst || it.kind === 'ch' ? [] : sec.previous.slice(at, at + it.uses), turning = !!into_ && at === along - 1;
          let way = ways[at] ?? 0;
          at += it.uses;
          for (let k = 0; k < it.makes; k++) {
            if (turning && k >= it.makes / 2 && it.makes > 1) way = 1;
            const id = stitches.length;
            stitches.push({ id, round: rounds.length, index: made_.length, kind: it.kind, st: it.st, loop: it.loop === 'both' ? null : it.loop ?? null, way: into.length ? way : 0, into: it.kind === 'ch' ? [] : into, src: { line, start: it.start, end: it.end } });
            made_.push(id);
          }
        }
        sec.previous = made_;
      }
      round.mapped = sec.building;
      rounds.push(round);
      sec.available = made;
      sec.begun++;
      sec.expected = number + 1;
      // A repeated round that fails would only repeat the same message.
      if (round.status === 'error') { sec.expected = last + 1; break; }
    }
  }

  // "Sew Arms to Body at R8, left and right". Read last, so a piece can be
  // sewn to one that comes later.
  function readSews() {
    const sews = [], group = parts.map((p) => p.id), top = (g) => { while (group[g] !== g) g = group[g]; return g; };
    const from = new Set(); // fabrics already sewn to something
    for (const p of parts) for (const q of p.onto) group[top(q)] = top(p.id);
    const fabric = parts.map((p) => top(p.id));
    for (const { line, end, said } of sewLines) {
      const bad = (m) => report('error', line, 0, end, m);
      const m = /^(.+?)\s+(?:on\s*to|to|on)\s+(?:the\s+)?(.+?)\s*\.?$/i.exec(said);
      if (!m) { bad('Say what to sew to what, like Sew Head to Body.'); continue; }
      const what = [];
      let lost = null;
      for (const name of list(m[1])) { const hit = find(name); if (!hit.length) lost ??= name; what.push(...hit); }
      if (lost) { bad(`I can't find a piece called "${lost}".${known()}`); continue; }
      // The target is the longest run of words that names a piece.
      const words = m[2].split(/(?<=[\s,])\s*/);
      let to = null, rest = '';
      for (let k = words.length; k > 0 && !to; k--) {
        const hit = find(words.slice(0, k).join(' ').replace(/[\s,:]+$/, ''));
        if (hit.length) { to = hit; rest = words.slice(k).join(' '); }
      }
      if (!to) { bad(`I can't find a piece called "${m[2].split(/\s*(?:,|\bat\b|\bbetween\b)/i)[0]}".${known()}`); continue; }
      if (to.length > 1) { bad(`There are ${to.length} pieces called that. Say which one, such as ${to[0].name}.`); continue; }
      to = to[0];

      // Where on it: rounds, then a side for each part being sewn.
      let at = null, end_ = null, wrong = null;
      const spots = [];
      rest = rest.replace(/\b(?:r|rnds?|rounds?|rows?)\s*\.?\s*(\d+)(?:\s*(?:-|–|to|and)\s*(?:r(?:nds?|ounds?)?\s*)?(\d+))?/gi, (_, a, b) => { at = [Number(a), Number(b ?? a)]; return ' '; });
      let counting = false;
      for (const chunk of rest.toLowerCase().split(/,|\band\b|&|\+/)) {
        let side = null;
        for (const w of chunk.split(/[\s.-]+/).filter(Boolean)) {
          if (Object.hasOwn(SIDES, w)) side = side ? [side[0] + SIDES[w][0], side[1] + SIDES[w][1]] : SIDES[w];
          else if (w === 'top' || w === 'bottom') end_ = w;
          else if (/^st(itch(es)?|s)?$/.test(w)) counting = true;
          else if (counting && /^\d+$/.test(w)) spots.push({ stitch: Number(w) });
          else if (!/^(at|on|the|side|sides|of|its|between|in|end|each|either|with|both)$/.test(w)) wrong ??= w;
        }
        if (side) spots.push({ side });
      }
      if (wrong) { bad(`I don't know where "${wrong}" is. Try a round and a side, like at R8, left. The sides are left, right, front and back.`); continue; }
      let on = null;
      if (at) {
        on = [Math.min(...at), Math.max(...at)].map((n) => to.rounds.find((r) => rounds[r].number === n));
        if (on.some((r) => r === undefined)) { bad(`${to.name || 'That piece'} has no round ${at.find((n) => !to.rounds.some((r) => rounds[r].number === n))} to sew to.`); continue; }
      }
      const some = what.filter((p) => p.last >= p.first);
      if (some.length < what.length || to.last < to.first) { bad("One of these pieces has no working rounds yet, so I can't sew it."); continue; }
      if (spots.length > 1 && spots.length !== what.length) { bad(`That's ${plural(spots.length, 'place')} for ${plural(what.length, 'piece')}. Give one place for each.`); continue; }
      if (spots.length === 1 && what.length > 1) { bad(`These ${what.length} pieces would all go in the same place. Give each its own, like left and right.`); continue; }

      what.forEach((p, k) => {
        if (p.used) return bad(`${p.name} is already crocheted into another piece at its open end, so it can't be sewn there.`);
        if (fabric[p.id] === fabric[to.id]) return bad(p === to ? `${p.name} can't be sewn to itself.` : `${p.name} and ${to.name} are already one piece.`);
        if (from.has(fabric[p.id])) return bad(`${p.name} is already sewn to something.`);
        if (top(p.id) === top(to.id)) return bad(`${p.name} and ${to.name} are already sewn together through other pieces. Sew the others to one main piece instead.`);
        let spot = spots[k] ?? {};
        const plainEnd = !on && !spots.length && !(what.length > 1);
        if (!spots.length && what.length > 1) { const a = Math.PI + (k * 2 * Math.PI) / what.length; spot = { side: [Math.round(Math.cos(a) * 1e6) / 1e6, Math.round(Math.sin(a) * 1e6) / 1e6] }; }
        else if (on && !spots.length) spot = { side: SIDES.front };
        const mine = rounds[p.rounds.at(-1)].makes, theirs = rounds[to.rounds.at(-1)].makes;
        // Two openings of about the same size are sewn edge to edge.
        const edge = plainEnd && !end_ && !to.used && !to.sealed && mine / theirs >= 0.6 && theirs / mine >= 0.6;
        if (spot.stitch && on && spot.stitch > rounds[on[0]].makes) return bad(`That round only has ${rounds[on[0]].makes} stitches.`);
        from.add(fabric[p.id]); group[top(p.id)] = top(to.id);
        p.sealed = true; if (edge) to.sealed = true;
        sews.push({ part: p.id, to: to.id, edge, end: plainEnd ? end_ ?? 'last' : on ? null : end_, rounds: on, side: spot.side ?? null, stitch: spot.stitch ?? null, line });
      });
    }
    return sews;
  }
}

// Parts that are crocheted together make one fabric. Lists the parts of each.
export function fabricsOf({ parts }) {
  const root = parts.map((p) => p.id), top = (i) => { while (root[i] !== i) i = root[i]; return i; };
  for (const p of parts) for (const q of p.onto) root[top(q)] = top(p.id);
  const all = new Map();
  for (const p of parts) if (p.last >= p.first) { const k = top(p.id); all.set(k, [...(all.get(k) ?? []), p.id]); }
  return [...all.values()];
}

// One fabric as a pattern of its own, numbered from zero. Two copies of a piece
// come out identical, so their yarn only has to be worked out once.
export function cutOut({ parts, rounds, stitches }, ids) {
  const out = { parts: [], rounds: [], stitches: [], sews: [] }, st = new Map(), pt = new Map(ids.map((id, i) => [id, i]));
  for (const id of ids) {
    const p = parts[id], first = out.stitches.length, r0 = out.rounds.length;
    for (const r of p.rounds) out.rounds.push({ makes: rounds[r].makes, mapped: true, part: pt.get(id) });
    for (let k = p.first; k <= p.last; k++) st.set(k, first + k - p.first);
    for (let k = p.first; k <= p.last; k++) {
      const s = stitches[k];
      out.stitches.push({ id: st.get(k), part: pt.get(id), round: r0 + p.rounds.indexOf(s.round), index: s.index, kind: s.kind, st: s.st, loop: s.loop, way: s.way, into: s.into.map((q) => st.get(q)) });
    }
    out.parts.push({ id: pt.get(id), onto: p.onto.map((q) => pt.get(q)), chain: p.chain, rounds: p.rounds.map((_, i) => r0 + i), first, last: out.stitches.length - 1, sealed: p.sealed, used: p.used });
  }
  return out;
}
