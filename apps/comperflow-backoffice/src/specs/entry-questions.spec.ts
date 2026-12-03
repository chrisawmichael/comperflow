import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { EntryQuestionsEditor } from '../app/components/entry-questions-editor';
import {
  addQuestion,
  moveQuestion,
  removeQuestion,
  updateQuestion,
  type DraftQuestion,
} from '../app/models/entry-questions';

const rows: readonly DraftQuestion[] = [
  { kind: 'question', question: 'A', answer: '1' },
  { kind: 'question', question: 'B', answer: '2' },
  { kind: 'tiebreaker', question: 'C', answer: '' },
];

describe('entry question helpers', () => {
  it('adds an empty question row up to the cap', () => {
    expect(addQuestion(rows)).toHaveLength(4);
    expect(addQuestion(rows)[3]).toEqual({ kind: 'question', question: '', answer: '' });
    const full = Array.from({ length: 10 }, () => rows[0]);
    expect(addQuestion(full)).toBe(full);
  });

  it('removes a row by index', () => {
    expect(removeQuestion(rows, 1).map((row) => row.question)).toEqual(['A', 'C']);
  });

  it('moves a row and ignores out-of-range moves', () => {
    expect(moveQuestion(rows, 2, -1).map((row) => row.question)).toEqual(['A', 'C', 'B']);
    expect(moveQuestion(rows, 0, 1).map((row) => row.question)).toEqual(['B', 'A', 'C']);
    expect(moveQuestion(rows, 0, -1)).toBe(rows);
    expect(moveQuestion(rows, 2, 1)).toBe(rows);
  });

  it('updates one row without touching the others', () => {
    const next = updateQuestion(rows, 1, { answer: 'x' });
    expect(next[1]).toEqual({ kind: 'question', question: 'B', answer: 'x' });
    expect(next[0]).toBe(rows[0]);
  });
});

@Component({
  imports: [EntryQuestionsEditor],
  template: `<cf-entry-questions-editor [questions]="questions()" (change)="questions.set($event)" />`,
})
class Host {
  readonly questions = signal<readonly DraftQuestion[]>(rows);
}

describe('EntryQuestionsEditor', () => {
  function mount() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const el = <T extends HTMLElement>(id: string): T => {
      const found = root.querySelector<T>(`[data-testid="${id}"]`);
      if (!found) throw new Error(`missing ${id}`);
      return found;
    };
    const texts = () => fixture.componentInstance.questions().map((row) => row.question);
    return { fixture, root, el, texts };
  }

  it('renders one row per question and edits text and kind', () => {
    const { fixture, el } = mount();
    expect(el<HTMLInputElement>('entry-question-text-1').value).toBe('B');
    expect(el<HTMLInputElement>('entry-question-answer-0').value).toBe('1');
    expect(el<HTMLSelectElement>('entry-question-kind-2').value).toBe('tiebreaker');

    const text = el<HTMLInputElement>('entry-question-text-1');
    text.value = 'B2';
    text.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const kind = el<HTMLSelectElement>('entry-question-kind-0');
    kind.value = 'tiebreaker';
    kind.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(fixture.componentInstance.questions()[1].question).toBe('B2');
    expect(fixture.componentInstance.questions()[0].kind).toBe('tiebreaker');
  });

  it('adds, reorders and removes rows', () => {
    const { fixture, el, texts } = mount();
    el('entry-question-add').click();
    fixture.detectChanges();
    expect(texts()).toEqual(['A', 'B', 'C', '']);

    el('entry-question-down-0').click();
    fixture.detectChanges();
    expect(texts()).toEqual(['B', 'A', 'C', '']);

    el('entry-question-up-2').click();
    fixture.detectChanges();
    expect(texts()).toEqual(['B', 'C', 'A', '']);

    el('entry-question-remove-1').click();
    fixture.detectChanges();
    expect(texts()).toEqual(['B', 'A', '']);
  });

  it('disables the first up and last down buttons', () => {
    const { el } = mount();
    expect(el<HTMLButtonElement>('entry-question-up-0').disabled).toBe(true);
    expect(el<HTMLButtonElement>('entry-question-down-2').disabled).toBe(true);
    expect(el<HTMLButtonElement>('entry-question-down-0').disabled).toBe(false);
  });
});
