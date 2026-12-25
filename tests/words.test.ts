import { describe, expect, test, vi } from 'vitest';
import { addWord, cleanSelection, findWord, lookUp, pickTranslation, pickWiktionary, sentenceWith } from '../src/domain/words';
import { MemoryAdapter } from '../src/storage/memoryAdapter';
import { createStore, defaultData, parseData } from '../src/storage/store';

const mm = (translatedText: string, matches: unknown[] = [], responseStatus: number | string = 200) => ({ responseStatus, responseData: { translatedText }, matches });
const dict = (...forms: string[]) => [{ word: 'w', phonetic: '/x/', sourceUrls: forms.map((x) => `https://en.wiktionary.org/wiki/${x}`), meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'one' }, { definition: 'two', example: 'ex' }, { definition: 'three' }] }] }];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const wiki = (pages: Record<string, string> = {}) => ({ query: { pages: Object.entries(pages).map(([title, content]) => ({ title, revisions: [{ slots: { main: { content } } }] })) } });
const service = (tr: (q: string) => unknown, def: () => Response, wk: () => Response = () => json(wiki())) => async (url: string) =>
  url.includes('wiktionary.org/w/api') ? wk() : url.includes('mymemory') ? json(tr(new URL(url).searchParams.get('q')!)) : def();
const setup = (en: string, cs = '') => { const s = createStore(new MemoryAdapter()); addWord(s, en, '', cs); return s; };

test('selection: accepts words and short phrases, rejects the rest', () => {
  expect(cleanSelection(' “reluctant,” ')).toBe('reluctant');
  expect(cleanSelection('put  up\nwith.')).toBe('put up with');
  expect(cleanSelection('doesn’t')).toBe("doesn't");
  for (const bad of ['', 'a', '42', 'příliš', 'one two three four five six seven', 'word 7 word']) expect(cleanSelection(bad), bad).toBeNull();
});

test('context is the sentence with the word', () => {
  expect(sentenceWith('It rained. She was Reluctant to go! Then?', 'reluctant')).toBe('She was Reluctant to go!');
  expect(sentenceWith('reluctant', 'reluctant')).toBe('');
});

test('translation: merges exact matches, drops echoes and similar phrases', () => {
  expect(pickTranslation(mm('worse.', [{ segment: 'Worse', translation: 'Horší', match: 0.98 }, { segment: 'worse off', translation: 'chudší', match: 0.97 }]), 'worse')).toBe('horší');
  expect(pickTranslation(mm('vést', [{ segment: 'lead', translation: 'olovo', match: 1 }, { segment: 'lead', translation: 'vést', match: 1 }]), 'lead')).toBe('vést, olovo');
  expect(() => pickTranslation(mm('MYMEMORY WARNING', [], '429'), 'x')).toThrow();
});

const SNEEZE = `{{trans-top|expel air}}
* Chinese: {{t|zh|x}}
* Czech: {{t+|cs|kýchat|impf}}, {{t+|cs|[[kýchnout]]|pf}}, {{t|cs|třetí}}
* Danish: {{t|da|nyse}}
{{trans-bottom}}
{{trans-top|act}}
* Czech: {{t+|cs|kýchnutí|n}}
{{trans-bottom}}`;

test('Wiktionary: Czech only, two per sense, missing pages are skipped', () => {
  const pages = wiki({ sneeze: SNEEZE, 'draw/translations': '{{trans-top|picture}}\n* Czech: {{t|cs|kreslit}}\n{{trans-bottom}}' });
  expect(pickWiktionary(pages, ['sneezed', 'sneeze'])).toBe('kýchat, kýchnout, kýchnutí');
  expect(pickWiktionary(pages, ['draw'])).toBe('kreslit');
  expect(pickWiktionary({ query: { pages: [{ title: 'x', missing: true }] } }, ['x'])).toBe('');
});

describe('lookup', () => {
  test('fills the word in', async () => {
    const s = setup('Reluctant');
    await lookUp(s, 'Reluctant', service(() => mm('neochotný'), () => json(dict('reluctant'))));
    expect(findWord(s, 'reluctant')).toMatchObject({ cs: 'neochotný', machine: true, done: true, phonetic: '/x/', meanings: [{ pos: 'verb', defs: [{ text: 'one' }, { text: 'two', example: 'ex' }] }] });
  });
  test('prefers Wiktionary, also through the base form, and replaces a machine translation later', async () => {
    const s = setup('sneezed');
    const def = () => json(dict('sneeze', 'sneezed'));
    await lookUp(s, 'sneezed', service(() => mm('kysel'), def, () => json({}, 429)));
    expect(findWord(s, 'sneezed')).toMatchObject({ cs: 'kysel', machine: true, done: false });
    await lookUp(s, 'sneezed', service(() => mm('kysel'), def, () => json(wiki({ sneeze: SNEEZE }))));
    expect(findWord(s, 'sneezed')).toMatchObject({ cs: 'kýchat, kýchnout, kýchnutí', machine: false, done: true, base: 'sneeze' });
  });
  test('an unknown word is finished, a failed service can be retried', async () => {
    const s = setup('on tiptoe');
    await lookUp(s, 'on tiptoe', service(() => mm('na špičkách'), () => json({}, 500)));
    expect(findWord(s, 'on tiptoe')).toMatchObject({ cs: 'na špičkách', done: false });
    await lookUp(s, 'on tiptoe', service(() => mm('na špičkách'), () => json({}, 404)));
    expect(findWord(s, 'on tiptoe')).toMatchObject({ cs: 'na špičkách', done: true, meanings: [] });
  });
  test('offline keeps the word; own translation is never overwritten; deleted word stays deleted', async () => {
    const off = setup('stingy');
    await lookUp(off, 'stingy', vi.fn().mockRejectedValue(new TypeError('offline')));
    expect(findWord(off, 'stingy')).toMatchObject({ cs: '', done: false });
    const own = setup('stingy', 'skoupý');
    await lookUp(own, 'stingy', service(() => mm('lakomý'), () => json(dict('stingy'))));
    expect(findWord(own, 'stingy')?.cs).toBe('skoupý');
    const gone = setup('stingy');
    const job = lookUp(gone, 'stingy', service(() => mm('lakomý'), () => json(dict('stingy'))));
    gone.update((d) => { d.words = []; });
    await job;
    expect(gone.get().words).toEqual([]);
  });
});

test('the same word is saved once; data from before the dictionary still load', () => {
  const s = setup('Wolf');
  addWord(s, 'wolf');
  expect(s.get().words).toHaveLength(1);
  const { words: _words, ...old } = defaultData();
  old.settings.examDate = '2027-01-01';
  expect(parseData(JSON.stringify(old))).toMatchObject({ words: [], settings: { examDate: '2027-01-01' } });
});

test('every Part 1 option can be added to the dictionary', () => {
  const sets = import.meta.glob<{ questions: { options: Record<string, string> }[] }>('../src/content/data/rue/part1/*.json', { eager: true, import: 'default' });
  const options = Object.values(sets).flatMap((s) => s.questions.flatMap((q) => Object.values(q.options)));
  expect(options.length).toBeGreaterThan(1000);
  expect(options.filter((o) => !cleanSelection(o))).toEqual([]);
});
