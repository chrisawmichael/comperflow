import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CompetitionTable } from '../app/components/competition-table';
import { CompetitionTiles } from '../app/components/competition-tiles';
import { makeCompetition } from './fixtures';

const STEPS = ['Like & save this post', 'Follow @mydorisuk', 'Tag a friend in the comments'];

function renderTile(entryRequirements: readonly string[] | undefined): HTMLElement {
  const fixture = TestBed.createComponent(CompetitionTiles);
  fixture.componentRef.setInput('competitions', [makeCompetition({ entryRequirements })]);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

function renderTable(entryRequirements: readonly string[] | undefined): HTMLElement {
  const fixture = TestBed.createComponent(CompetitionTable);
  fixture.componentRef.setInput('competitions', [makeCompetition({ entryRequirements })]);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

function texts(root: HTMLElement): (string | null)[] {
  return Array.from(root.querySelectorAll('[data-testid="entry-requirement"]')).map((item) => item.textContent?.trim() ?? null);
}

describe('entry requirements', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('lists how to enter on a tile', () => {
    const tile = renderTile(STEPS);
    expect(texts(tile)).toEqual(STEPS);
    expect(tile.querySelector('[data-testid="entry-requirements"]')?.textContent).toContain('How to enter');
  });

  it('lists how to enter in a table row', () => {
    expect(texts(renderTable(STEPS))).toEqual(STEPS);
  });

  it('shows nothing when the page stated no requirements', () => {
    expect(renderTile([]).querySelector('[data-testid="entry-requirements"]')).toBeNull();
    expect(renderTable(undefined).querySelector('[data-testid="entry-requirements"]')).toBeNull();
  });
});
