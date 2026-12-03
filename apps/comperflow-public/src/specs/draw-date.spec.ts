import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CompetitionTable } from '../app/components/competition-table';
import { CompetitionTiles } from '../app/components/competition-tiles';
import { makeCompetition } from './fixtures';

function drawTexts<T>(component: Type<T>, drawDate: string | null): string[] {
  const fixture = TestBed.createComponent(component);
  fixture.componentRef.setInput('competitions', [makeCompetition({ drawDate })]);
  fixture.detectChanges();
  const nodes = (fixture.nativeElement as HTMLElement).querySelectorAll('[data-testid="draw-date"]');
  return Array.from(nodes, (node) => node.textContent?.trim() ?? '');
}

describe('draw date display', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('shows the draw date in the table when known', () => {
    expect(drawTexts(CompetitionTable, '2026-12-07')).toEqual(['Draw 7 Dec 2026']);
  });

  it('hides the draw date in the table when null', () => {
    expect(drawTexts(CompetitionTable, null)).toEqual([]);
  });

  it('shows the draw date in the tile when known', () => {
    expect(drawTexts(CompetitionTiles, '2026-12-07')).toEqual(['Draw 7 Dec 2026']);
  });

  it('hides the draw date in the tile when null', () => {
    expect(drawTexts(CompetitionTiles, null)).toEqual([]);
  });
});
