import type { Routes } from '@angular/router';
import { AUTH_ROUTES, authGuard } from '@comp-pulse/auth';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/directory-page').then((m) => m.DirectoryPage) },
  {
    path: 'competitions/:id',
    loadComponent: () => import('./pages/competition-page').then((m) => m.CompetitionPage),
  },
  ...AUTH_ROUTES,
  {
    path: 'account',
    canActivate: [authGuard],
    loadComponent: () => import('@comp-pulse/auth').then((m) => m.AccountPage),
  },
  { path: '**', redirectTo: '' },
];
