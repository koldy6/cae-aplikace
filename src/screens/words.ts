import { studyTopics } from '../content/loader';
import { addWord, cleanSelection, findWord, lookUp, sentenceWith, wordKey } from '../domain/words';
import { browserEnv, loadVoices, pickVoices } from '../media/tts';
import type { Store, Word } from '../storage/store';
import { h } from '../ui/h';
import type { Route } from '../ui/router';

/** The app's own checked translation, when the word is in Učivo. */
const ownTranslation = (en: string): string =>
  studyTopics.flatMap((t) => (t.kind === 'vocab' ? t.words : [])).find((w) => wordKey(w.en) === wordKey(en))?.cs ?? '';

const save = (store: Store, en: string, context = ''): Promise<void> => {
  addWord(store, en, context, ownTranslation(en));
  return lookUp(store, en);
};

const resultText = (w: Word | undefined): string =>
  w?.cs ? w.cs + (w.machine ? ' (strojový překlad)' : '') : w?.done ? 'překlad se nenašel, doplňte ho ve slovníčku' : 'uloženo, překlad se doplní, až budete online';

const PICK = 'word-pick';
/** A word to tap where text cannot be selected (answers in a <select>); opens the bar. */
export const wordButton = (en: string, context: string): HTMLElement =>
  h('button', { class: 'word-pick', type: 'button', lang: 'en', onclick: () => document.dispatchEvent(new CustomEvent(PICK, { detail: { en, context } })) }, en);

/** Bar at the bottom of every screen: select an English word or phrase and add it. */
export function wordBar(store: Store, main: HTMLElement): HTMLElement {
  const label = h('span', { class: 'word-bar__text', role: 'status' });
  const add = h('button', { class: 'btn', type: 'button' }, 'Přidat do slovníčku');
  const close = h('button', { class: 'btn btn--secondary', type: 'button', 'aria-label': 'Zavřít', onclick: () => { bar.hidden = true; } }, '✕');
  const bar = h('div', { class: 'word-bar', role: 'region', 'aria-label': 'Slovníček', hidden: true }, label, add, close);
  let current = '';
  let context = '';

  // Tapping the bar must not clear the selection first.
  bar.addEventListener('pointerdown', (e) => e.preventDefault());

  const show = (): void => {
    const known = findWord(store, current);
    add.hidden = !!known;
    label.replaceChildren(h('strong', { lang: 'en' }, current), known ? ` – ${resultText(known)}` : '');
    bar.hidden = false;
  };
  add.addEventListener('click', () => {
    const en = current;
    add.hidden = true;
    label.replaceChildren(h('strong', { lang: 'en' }, en), ' – překládám…');
    void save(store, en, context).then(() => { if (current === en && !bar.hidden) show(); });
  });

  document.addEventListener(PICK, (e) => {
    const d = (e as CustomEvent<{ en: string; context: string }>).detail;
    current = cleanSelection(d.en) ?? '';
    context = d.context;
    if (current) show();
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const sel = document.getSelection();
      const node = sel?.anchorNode;
      if (!sel || !node || sel.isCollapsed || !main.contains(node)) return;
      const en = cleanSelection(sel.toString());
      const el = node instanceof Element ? node : node.parentElement;
      if (!en || en === current && !bar.hidden || el?.closest('.words, textarea, input')) return;
      current = en;
      context = sentenceWith(el?.closest('p, li, label, dd, td, summary')?.textContent ?? '', en);
      show();
    }, 250);
  });
  window.addEventListener('hashchange', () => { bar.hidden = true; });
  return bar;
}

function speak(store: Store, text: string): void {
  const { synth, Utterance } = browserEnv();
  if (!synth || !Utterance) return;
  void loadVoices(synth).then((voices) => {
    const s = store.get().settings;
    const u = new Utterance(text);
    u.lang = 'en-GB';
    u.voice = pickVoices(voices, s.ttsVoiceA, s.ttsVoiceB).a;
    synth.cancel();
    synth.speak(u);
  });
}

export function wordsScreen(store: Store): ReturnType<Route['render']> {
  let fromCzech = false;
  const list = h('ul', { class: 'set-list' });
  const count = h('p', { class: 'muted', role: 'status' });
  const tools = h('div', { class: 'drill__actions' });

  const card = (w: Word): HTMLElement => {
    const id = `cs-${wordKey(w.en).replace(/[^a-z]/g, '-')}`;
    const en = h('span', { lang: 'en' }, w.en);
    const cs = w.cs || (w.done ? 'bez překladu' : 'čeká na překlad');
    const input = h('input', { class: 'input', id, type: 'text', value: w.cs, maxlength: 200 });
    const item = h('li', {}, h('details', { class: 'card' },
      h('summary', {}, fromCzech ? cs : en),
      h('p', {}, h('strong', {}, fromCzech ? en : cs), w.machine ? h('span', { class: 'muted' }, ' (strojový překlad, může být nepřesný)') : null, w.phonetic ? h('span', { class: 'muted' }, ` ${w.phonetic}`) : null,
        w.base && wordKey(w.base) !== wordKey(w.en) ? h('span', { class: 'muted' }, ' (základní tvar: ', h('span', { lang: 'en' }, w.base), ')') : null),
      w.meanings.map((m) => h('div', { lang: 'en' }, h('p', { class: 'muted' }, m.pos),
        h('ul', {}, m.defs.map((d) => h('li', {}, d.text, d.example ? h('p', { class: 'muted' }, h('em', {}, d.example)) : null))))),
      w.done && !w.meanings.length ? h('p', { class: 'muted' }, 'Anglické vysvětlení se pro tento výraz nenašlo.') : null,
      w.context ? h('p', {}, h('span', { class: 'muted' }, 'Kde jste na něj narazili: '), h('span', { lang: 'en' }, w.context)) : null,
      h('form', { class: 'word-edit', onsubmit: (e: Event) => {
        e.preventDefault();
        store.update(() => { w.cs = input.value.trim(); w.machine = false; });
        redraw(true);
      } }, h('label', { class: 'field-label', for: id }, 'Upravit překlad'), input, h('button', { class: 'btn btn--secondary', type: 'submit' }, 'Uložit')),
      h('div', { class: 'drill__actions' },
        h('button', { class: 'btn btn--secondary', type: 'button', onclick: () => speak(store, w.en) }, 'Přehrát výslovnost'),
        h('button', { class: 'btn btn--secondary', type: 'button', onclick: () => {
          if (!confirm(`Smazat „${w.en}“ ze slovníčku?`)) return;
          store.update((d) => { d.words = d.words.filter((x) => x !== w); });
          draw();
        } }, 'Smazat')),
    ));
    const redraw = (open: boolean): void => {
      const next = card(w);
      next.querySelector('details')!.open = open;
      item.replaceWith(next);
    };
    if (!w.done && navigator.onLine) {
      void lookUp(store, w.en).then(() => {
        // A failed lookup must not start another one; the next visit tries again.
        if (w.done && item.isConnected && !item.contains(document.activeElement)) redraw(item.querySelector('details')!.open);
      });
    }
    return item;
  };

  const draw = (): void => {
    const words = store.get().words;
    count.textContent = words.length ? `Slovíček: ${words.length}` : 'Zatím tu nic není.';
    tools.hidden = !words.length;
    swap.textContent = fromCzech ? 'Otočit: anglicky → česky' : 'Otočit: česky → anglicky';
    list.replaceChildren(...words.map(card));
  };
  const all = (open: boolean) => () => list.querySelectorAll('details').forEach((d) => (d.open = open));
  const swap = h('button', { class: 'btn', type: 'button', onclick: () => { fromCzech = !fromCzech; draw(); } });
  tools.append(swap,
    h('button', { class: 'btn btn--secondary', type: 'button', onclick: all(true) }, 'Ukázat vše'),
    h('button', { class: 'btn btn--secondary', type: 'button', onclick: all(false) }, 'Skrýt vše'));

  const field = h('input', { class: 'input', id: 'new-word', type: 'text', lang: 'en', maxlength: 60, autocapitalize: 'none', autocomplete: 'off' });
  const status = h('p', { role: 'status' });
  const form = h('form', { class: 'word-edit', onsubmit: (e: Event) => {
    e.preventDefault();
    const en = cleanSelection(field.value);
    status.textContent = !en ? 'Napište anglické slovo nebo krátkou frázi (nejvýš 6 slov).' : findWord(store, en) ? `„${en}“ už ve slovníčku je.` : '';
    if (!en || findWord(store, en)) return;
    addWord(store, en, '', ownTranslation(en));
    field.value = '';
    draw(); // the new card looks itself up
  } }, h('label', { class: 'field-label', for: 'new-word' }, 'Přidat slovíčko ručně'), field, h('button', { class: 'btn', type: 'submit' }, 'Přidat'));

  draw();
  return {
    title: 'Slovníček',
    content: h('div', { class: 'stack words' },
      h('h1', {}, 'Slovníček'),
      h('p', {}, 'Když v textu narazíte na neznámé slovo, označte ho (na mobilu podržte prst, na počítači dvojklik) a dole klepněte na „Přidat do slovníčku“.'),
      form, status, count, tools, list,
      h('p', { class: 'muted' }, 'Překlad: Wikislovník (CC BY-SA), a když tam slovo není, strojově MyMemory. Vysvětlení: Free Dictionary API. Těmto službám se posílá jen přidané slovo.'),
      h('a', { href: '#/' }, 'Domů')),
  };
}
