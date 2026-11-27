import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { EntryQuestionKind } from '@comp-pulse/shared-models';
import {
  ENTRY_QUESTION_KINDS,
  addQuestion,
  canAddQuestion,
  moveQuestion,
  removeQuestion,
  updateQuestion,
  type DraftQuestion,
} from '../models/entry-questions';

/** Edits the ordered list of entry questions and answers of one listing. */
@Component({
  selector: 'cp-entry-questions-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './entry-questions-editor.html',
  styleUrl: './entry-questions-editor.css',
})
export class EntryQuestionsEditor {
  readonly questions = input.required<readonly DraftQuestion[]>();
  readonly change = output<readonly DraftQuestion[]>();

  protected readonly kinds = ENTRY_QUESTION_KINDS;
  protected readonly canAdd = canAddQuestion;

  protected add(): void {
    this.change.emit(addQuestion(this.questions()));
  }

  protected remove(index: number): void {
    this.change.emit(removeQuestion(this.questions(), index));
  }

  protected move(index: number, offset: number): void {
    this.change.emit(moveQuestion(this.questions(), index, offset));
  }

  protected setKind(index: number, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const kind: EntryQuestionKind = value === 'tiebreaker' ? 'tiebreaker' : 'question';
    this.change.emit(updateQuestion(this.questions(), index, { kind }));
  }

  protected setText(index: number, field: 'question' | 'answer', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.change.emit(updateQuestion(this.questions(), index, { [field]: value }));
  }
}
