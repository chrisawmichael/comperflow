import type { Routes } from '@angular/router';

export const AUTH_ROUTES: Routes = [
  { path: 'login', loadComponent: () => import('./login-page').then((m) => m.LoginPage) },
  { path: 'auth/callback', loadComponent: () => import('./callback-page').then((m) => m.CallbackPage) },
  {
    path: 'auth/reset-password',
    loadComponent: () => import('./reset-password-page').then((m) => m.ResetPasswordPage),
  },
  { path: 'forbidden', loadComponent: () => import('./forbidden-page').then((m) => m.ForbiddenPage) },
];
