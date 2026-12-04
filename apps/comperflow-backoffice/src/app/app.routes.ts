import type { Routes } from '@angular/router';
import { AUTH_ROUTES, adminGuard } from '@comperflow/auth';

export const routes: Routes = [
  {
    path: '',
    canActivate: [adminGuard],
    loadComponent: () => import('./pages/review-page').then((m) => m.ReviewPage),
  },
  {
    path: 'captures',
    canActivate: [adminGuard],
    loadComponent: () => import('./pages/captures-page').then((m) => m.CapturesPage),
  },
  ...AUTH_ROUTES,
  { path: '**', redirectTo: '' },
];
