import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CompetitionTable } from '../app/components/competition-table';
import { CompetitionTiles } from '../app/components/competition-tiles';
import { descriptionSegments } from '../app/models/copy-segments';
import { makeCompetition } from './fixtures';
const URL = 'mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049';
const ANSWERS = 'Across\n6 POMPADOUR\n8 CHORE\n\nDown\n1 JOULE\n2 SPECIALISE';
const DESCRIPTION = `Email your answers to crossword@radiotimes.com putting CROSSWORD WEEK 49 in the subject line.\n\n${ANSWERS}`;
beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
describe('description copy segments', () => {
  it('puts copy targets after the address, the subject and the answers heading', () => {
    const segments = descriptionSegments(DESCRIPTION, URL);
    expect(segments.map((s) => s.text).join('')).toBe(DESCRIPTION);
    const marked = segments.filter((s) => s.copy);
    expect(marked.map((s) => s.copy)).toEqual([
      { value: 'crossword@radiotimes.com', label: 'email address' },
      { value: 'CROSSWORD WEEK 49', label: 'subject' },
      { value: ANSWERS, label: 'answers' },
    ]);
    expect(marked[0].text.endsWith('crossword@radiotimes.com')).toBe(true);
    expect(marked[1].text.endsWith('CROSSWORD WEEK 49')).toBe(true);
    expect(marked[2].text.endsWith('\n\nAcross')).toBe(true);
  });
  it('matches the address and subject regardless of case', () => {
    const segments = descriptionSegments('Send to Crossword@RadioTimes.com, subject crossword week 49.', URL);
    expect(segments.filter((s) => s.copy).map((s) => s.copy?.value)).toEqual(['crossword@radiotimes.com', 'CROSSWORD WEEK 49']);
  });
  it('adds no email icons for a web entry link', () => {
    const segments = descriptionSegments('Email crossword@radiotimes.com for help.', 'https://example.com/win');
    expect(segments).toEqual([{ text: 'Email crossword@radiotimes.com for help.' }]);
  });
  it('adds no icon for an address or subject the text does not mention', () => {
    expect(descriptionSegments('Win theatre tokens.', URL)).toEqual([{ text: 'Win theatre tokens.' }]);
  });
  it('copies the answers even when the description is only the answer list', () => {
    const segments = descriptionSegments(ANSWERS, URL);
    expect(segments[0]).toEqual({ text: 'Across', copy: { value: ANSWERS, label: 'answers' } });
  });
});
describe('copy icons in the directory', () => {
  const views: readonly Type<unknown>[] = [CompetitionTable, CompetitionTiles];
  for (const component of views) {
    it(`copies the address, subject and whole answer block in ${component.name}`, async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const fixture = TestBed.createComponent(component);
      fixture.componentRef.setInput('competitions', [makeCompetition({ url: URL, description: DESCRIPTION })]);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-testid="copy-button"]'));
      expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Copy email address', 'Copy subject', 'Copy answers']);
      // The icons add no visible text: the description reads exactly as stored.
      expect(root.querySelector('[data-testid="description"]')?.textContent).toBe(DESCRIPTION);
      for (const button of buttons) button.click();
      await fixture.whenStable();
      expect(writeText.mock.calls.map(([value]) => value)).toEqual(['crossword@radiotimes.com', 'CROSSWORD WEEK 49', ANSWERS]);
    });
  }
});
