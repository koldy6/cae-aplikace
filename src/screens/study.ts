import { studyTopics } from '../content/loader';
import type { GrammarTopic, StudyTopic, VocabTopic } from '../content/types';
import { labelBadge } from '../ui/components';
import { h } from '../ui/h';
import type { Route } from '../ui/router';

export function studyListScreen(): ReturnType<Route['render']> {
  const group = (kind: StudyTopic['kind'], title: string) => h('section', { class: 'stack' }, h('h2', {}, title),
    h('ul', { class: 'set-list' }, studyTopics.filter((t) => t.kind === kind).map((t) => h('li', { class: 'set-item' },
      h('a', { class: 'set-item__link', lang: 'en', href: `#/study/${t.id}` }, t.title),
      h('span', { class: 'set-item__score' }, t.kind === 'vocab' ? `Výrazů: ${t.words.length}` : `Otázek: ${t.quiz.length}`)))));
  return { title: 'Učivo', content: h('div', { class: 'stack' }, h('h1', {}, 'Učivo'), group('grammar', 'Gramatika'), group('vocab', 'Slovní zásoba'), h('a', { href: '#/' }, 'Domů')) };
}

/** Buttons that open or close every card in `list` at once. */
const toggles = (list: HTMLElement) => h('div', { class: 'drill__actions' }, ([['Ukázat vše', true], ['Skrýt vše', false]] as const).map(([label, open]) =>
  h('button', { class: 'btn btn--secondary', type: 'button', onclick: () => list.querySelectorAll('details').forEach((d) => (d.open = open)) }, label)));

function grammarView(t: GrammarTopic): HTMLElement[] {
  const quiz = h('ol', { class: 'stack' }, t.quiz.map((q) => h('li', {}, h('details', { class: 'card' },
    h('summary', {}, q.question), h('p', { lang: 'en' }, h('strong', {}, q.answer)), h('p', {}, q.whyCs)))));
  return [
    h('p', {}, t.introCs),
    ...t.points.map((p) => h('section', {}, h('p', {}, h('strong', {}, p.ruleCs)), h('ul', { lang: 'en' }, p.examples.map((e) => h('li', {}, e))))),
    h('h2', {}, 'Časté chyby'),
    h('ul', { class: 'stack' }, t.mistakes.map((m) => h('li', {}, h('span', { class: 'muted' }, 'Špatně: '), h('s', { lang: 'en' }, m.wrong), h('br'), h('span', { class: 'muted' }, 'Správně: '), h('strong', { lang: 'en' }, m.right)))),
    h('h2', {}, 'Vyzkoušejte si'),
    h('p', { class: 'muted' }, 'Nejdřív odpovězte sami, pak otázku rozklikněte.'),
    toggles(quiz), quiz,
  ];
}

function vocabView(t: VocabTopic): HTMLElement[] {
  let fromCzech = true;
  const list = h('ul', { class: 'set-list' });
  const swap = h('button', { class: 'btn', type: 'button' });
  const draw = (): void => {
    swap.textContent = fromCzech ? 'Otočit: anglicky → česky' : 'Otočit: česky → anglicky';
    list.replaceChildren(...t.words.map((w) => {
      const en = h('span', { lang: 'en' }, w.en);
      return h('li', {}, h('details', { class: 'card' }, h('summary', {}, fromCzech ? w.cs : en), h('p', {}, h('strong', {}, fromCzech ? en : w.cs)), h('p', { lang: 'en' }, w.example)));
    }));
  };
  swap.addEventListener('click', () => { fromCzech = !fromCzech; draw(); });
  draw();
  return [h('p', { class: 'muted' }, 'Vybavte si překlad a kartičku rozklikněte.'), swap, toggles(list), list];
}

export function studyScreen(id: string): ReturnType<Route['render']> {
  const t = studyTopics.find((x) => x.id === id);
  if (!t) return { title: 'Nenalezeno', content: h('div', { class: 'stack' }, h('h1', {}, 'Téma nenalezeno'), h('a', { href: '#/study' }, 'Zpět na učivo')) };
  return { title: t.title, content: h('div', { class: 'stack' }, h('h1', { lang: 'en' }, t.title), labelBadge(t.label), t.kind === 'grammar' ? grammarView(t) : vocabView(t), h('a', { href: '#/study' }, 'Zpět na učivo')) };
}
