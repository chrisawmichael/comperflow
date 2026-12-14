import type { Routes } from '@angular/router';
import { AUTH_ROUTES, authGuard } from '@comperflow/auth';

export const routes: Routes = [
  {
    path: '',
    // The directory is the screen visitors come back to, so it arrives from the left.
    data: { viewTransition: 'back' },
    loadComponent: () => import('./pages/directory-page').then((m) => m.DirectoryPage),
  },
  {
    path: 'competitions/:id',
    loadComponent: () => import('./pages/competition-page').then((m) => m.CompetitionPage),
  },
  {
    path: 'privacy',
    loadComponent: () => import('./pages/privacy-page').then((m) => m.PrivacyPage),
  },
  ...AUTH_ROUTES,
  {
    path: 'account',
    canActivate: [authGuard],
    loadComponent: () => import('@comperflow/auth').then((m) => m.AccountPage),
  },
  { path: '**', redirectTo: '' },
];
