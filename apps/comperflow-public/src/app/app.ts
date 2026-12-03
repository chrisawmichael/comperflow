import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LoadingOverlay } from '@comperflow/loading';

@Component({
  selector: 'cf-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, LoadingOverlay],
  template: '<router-outlet /><cf-loading-overlay />',
})
export class App {}
