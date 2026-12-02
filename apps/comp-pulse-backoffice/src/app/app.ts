import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LoadingOverlay } from '@comp-pulse/loading';

@Component({
  selector: 'cp-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, LoadingOverlay],
  template: '<router-outlet /><cp-loading-overlay />',
})
export class App {}
