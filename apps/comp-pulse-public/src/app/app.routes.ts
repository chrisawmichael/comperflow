import type { Routes } from '@angular/router';
import { AUTH_ROUTES } from '@comp-pulse/auth';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/directory-page').then((m) => m.DirectoryPage) },
  ...AUTH_ROUTES,
  { path: '**', redirectTo: '' },
];
