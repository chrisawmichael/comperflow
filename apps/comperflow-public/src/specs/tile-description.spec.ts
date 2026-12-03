import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CompetitionTiles } from '../app/components/competition-tiles';
import { makeCompetition } from './fixtures';
function renderTile(description: string): HTMLElement {
  const fixture = TestBed.createComponent(CompetitionTiles);
  fixture.componentRef.setInput('competitions', [makeCompetition({ description })]);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}
describe('tile description', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('uses the expandable clamped text, as the table does', () => {
    const tile = renderTile('Win theatre tokens.');
    const clamped = tile.querySelector('cf-clamped-text [data-testid="description"]');
    expect(clamped?.textContent).toBe('Win theatre tokens.');
    expect(clamped?.classList.contains('is-clamped')).toBe(true);
  });
  it('keeps the line breaks of a crossword answer list', () => {
    const tile = renderTile('Win theatre tokens.\n\nAcross\n6 POMPADOUR\n\nDown\n1 JOULE');
    expect(tile.querySelector('[data-testid="description"]')?.textContent).toBe(
      'Win theatre tokens.\n\nAcross\n6 POMPADOUR\n\nDown\n1 JOULE',
    );
  });
  it('shows no description block when the description is empty', () => {
    expect(renderTile('').querySelector('cf-clamped-text')).toBeNull();
  });
});
