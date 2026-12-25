import { z } from 'zod';
import type { Store, Word } from '../storage/store';

const MAX_WORDS = 6;

/** Selected text → word or short phrase to look up; null when it is not one (a paragraph, numbers, Czech). */
export function cleanSelection(raw: string): string | null {
  const s = raw.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  return s.length >= 2 && s.length <= 60 && s.split(' ').length <= MAX_WORDS && /^[A-Za-z][A-Za-z' -]*$/.test(s) ? s : null;
}

/** "Reluctant" and "reluctant" are one entry. */
export const wordKey = (en: string): string => en.toLowerCase();

/** The sentence of `text` that contains `en`; empty when there is none worth keeping. */
export function sentenceWith(text: string, en: string): string {
  const flat = text.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const s = (flat.match(/[^.!?]+(?:[.!?]+['"”]*|$)/g) ?? []).find((x) => x.toLowerCase().includes(wordKey(en)))?.trim() ?? '';
  return s.length <= 300 && s.split(' ').length > en.split(' ').length + 1 ? s : '';
}

const MyMemory = z.object({
  responseStatus: z.coerce.number(),
  responseData: z.object({ translatedText: z.string().nullable() }),
  matches: z.array(z.object({ segment: z.string(), translation: z.string().nullable(), match: z.coerce.number() })).catch([]),
});
const Dictionary = z.array(z.object({
  word: z.string(),
  phonetic: z.string().optional(),
  sourceUrls: z.array(z.string()).catch([]),
  meanings: z.array(z.object({
    partOfSpeech: z.string(),
    definitions: z.array(z.object({ definition: z.string(), example: z.string().optional() })),
  })),
}));

const bare = (s: string): string => s.trim().replace(/[.,;:!?]+$/, '').toLowerCase();

/** Up to 3 different translations; an answer that only repeats the English word is no translation. */
export function pickTranslation(json: unknown, en: string): string {
  const r = MyMemory.parse(json);
  if (r.responseStatus !== 200) throw new Error(`MyMemory ${r.responseStatus}`); // e.g. daily limit: try again later
  const all = [r.responseData.translatedText, ...r.matches.filter((m) => m.match >= 0.95 && bare(m.segment) === bare(en)).map((m) => m.translation)];
  return [...new Set(all.map((t) => bare(t ?? '')))].filter((t) => t && t !== bare(en) && t.length <= 80).slice(0, 3).join(', ');
}

const Wiki = z.object({ query: z.object({ pages: z.array(z.object({
  title: z.string(),
  revisions: z.array(z.object({ slots: z.object({ main: z.object({ content: z.string() }) }) })).optional(),
})) }) });

/** Human-made Czech translations from Wiktionary pages: 2 per sense, 4 in total. `titles` in order of preference. */
export function pickWiktionary(json: unknown, titles: string[]): string {
  const pages = Wiki.parse(json).query.pages;
  const found = titles.flatMap((t) => pages.filter((p) => p.title.replace('/translations', '') === t))
    .flatMap((p) => p.revisions?.[0]?.slots.main.content.split('{{trans-top').slice(1) ?? [])
    .flatMap((sense) => {
      const line = /^\*:? *Czech:(.*)$/m.exec(sense.split('{{trans-bottom')[0] ?? '')?.[1] ?? '';
      return [...line.matchAll(/\{\{tt?(?:\+|-simple)?\|cs\|([^|}]+)/g)].slice(0, 2).map((m) => (m[1] ?? '').replace(/[[\]]/g, '').trim());
    });
  return [...new Set(found)].filter(Boolean).slice(0, 4).join(', ');
}

export function pickMeanings(json: unknown): Pick<Word, 'phonetic' | 'meanings'> & { forms: string[] } {
  const entries = Dictionary.parse(json);
  const byPos = new Map<string, Word['meanings'][number]['defs']>();
  for (const m of entries.flatMap((e) => e.meanings)) {
    const defs = byPos.get(m.partOfSpeech) ?? [];
    defs.push(...m.definitions.slice(0, 2 - Math.min(defs.length, 2)).map((d) => ({ text: d.definition, example: d.example ?? '' })));
    byPos.set(m.partOfSpeech, defs);
  }
  return {
    // Source pages: "sneezed" → sneeze, sneezed
    forms: [...new Set(entries.flatMap((e) => e.sourceUrls).map((u) => decodeURIComponent(u.split('/').pop() ?? '').replace(/_/g, ' ')))].filter(Boolean),
    phonetic: entries.find((e) => e.phonetic)?.phonetic ?? '',
    meanings: [...byPos].filter(([, defs]) => defs.length).slice(0, 4).map(([pos, defs]) => ({ pos, defs })),
  };
}

type Fetch = (url: string) => Promise<Response>;
const get: Fetch = (url) => fetch(url, { signal: AbortSignal.timeout(10_000), credentials: 'omit', referrerPolicy: 'no-referrer' });

const translate = async (en: string, f: Fetch): Promise<string> => {
  const r = await f(`https://api.mymemory.translated.net/get?langpair=en%7Ccs&q=${encodeURIComponent(en)}`);
  if (!r.ok) throw new Error(`MyMemory ${r.status}`);
  return pickTranslation(await r.json(), en);
};
const fromWiktionary = async (titles: string[], f: Fetch): Promise<string> => {
  const pages = titles.flatMap((t) => [t, `${t}/translations`]).join('|');
  const r = await f(`https://en.wiktionary.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(pages)}`);
  if (!r.ok) throw new Error(`Wiktionary ${r.status}`);
  return pickWiktionary(await r.json(), titles);
};
const define = async (en: string, f: Fetch): Promise<ReturnType<typeof pickMeanings>> => {
  const r = await f(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(en)}`);
  if (r.status === 404) return { forms: [], phonetic: '', meanings: [] }; // unknown word: nothing to retry
  if (!r.ok) throw new Error(`Dictionary ${r.status}`);
  return pickMeanings(await r.json());
};

const running = new Map<string, Promise<void>>();

/** Fill in translation and meanings of a saved word. On failure the word stays `done: false` and can be tried again. */
export function lookUp(store: Store, en: string, f: Fetch = get): Promise<void> {
  const key = wordKey(en);
  const job = running.get(key) ?? (async () => {
    let ok = true;
    const failed = (): null => { ok = false; return null; };
    const dict = await define(key, f).catch(failed);
    const forms = dict?.forms ?? [];
    const human = await fromWiktionary([...new Set([key, ...forms])].slice(0, 4), f).catch(failed);
    const cs = human || (await translate(key, f).catch(failed)) || '';
    store.update((d) => {
      const w = d.words.find((x) => wordKey(x.en) === key);
      if (!w) return; // deleted meanwhile
      if (!w.cs || (w.machine && cs)) Object.assign(w, { cs, machine: !!cs && !human }); // never overwrite a checked or typed one
      if (dict) Object.assign(w, { base: forms[0] ?? '', phonetic: dict.phonetic, meanings: dict.meanings });
      w.done = ok;
    });
  })().finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

export const findWord = (store: Store, en: string): Word | undefined => store.get().words.find((w) => wordKey(w.en) === wordKey(en));

/** Save a new word (newest first). `cs` is known when the word comes from the app's own vocabulary. */
export function addWord(store: Store, en: string, context = '', cs = ''): void {
  if (findWord(store, en)) return;
  store.update((d) => d.words.unshift({ en, cs, machine: false, base: '', phonetic: '', meanings: [], context, addedAt: new Date().toISOString(), done: false }));
}
