import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { completeHolidayLabels } from '../src/holiday-labels';

describe('completeHolidayLabels', () => {
  it('files a UK holiday under holidays and uk-holidays', () => {
    assert.deepEqual(completeHolidayLabels(['holidays'], 'Two nights in a Cornish hotel'), ['holidays', 'uk-holidays']);
  });
  it('files a holiday abroad under holidays and foreign-holidays', () => {
    assert.deepEqual(completeHolidayLabels(['holidays'], 'A week in a hotel in Japan'), ['holidays', 'foreign-holidays']);
  });
  it('adds holidays when only the destination label was given', () => {
    assert.deepEqual(completeHolidayLabels(['uk-holidays'], 'A break in the Lake District'), ['uk-holidays', 'holidays']);
  });
  it('does not contradict a destination label the listing already carries', () => {
    assert.deepEqual(completeHolidayLabels(['holidays', 'foreign-holidays'], 'Flights to Tokyo'), ['holidays', 'foreign-holidays']);
  });
  it('leaves a holiday that names no destination as holidays', () => {
    assert.deepEqual(completeHolidayLabels(['holidays'], 'A holiday for two'), ['holidays']);
  });
  it('adds neither destination label when the prize offers both', () => {
    assert.deepEqual(completeHolidayLabels(['holidays'], 'A week in Cornwall or a week in Japan'), ['holidays']);
  });
  it('does not read a place name out of another word', () => {
    assert.deepEqual(completeHolidayLabels(['holidays'], 'A holiday in Kentucky'), ['holidays']);
    assert.deepEqual(completeHolidayLabels(['holidays'], 'An Indian cookery holiday'), ['holidays']);
  });
  it('does not add a destination label to a prize that is not a holiday', () => {
    assert.deepEqual(completeHolidayLabels(['cash'], 'Spend £500 on a trip to Japan'), ['cash']);
    assert.deepEqual(completeHolidayLabels(['cars'], 'A car for a week in Cornwall'), ['cars']);
  });
});
