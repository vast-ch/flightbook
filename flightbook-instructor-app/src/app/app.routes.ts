import { Routes } from '@angular/router';
import { AuthGuardService } from './core/services/auth-guard.service';

export const routes: Routes = [
  {
    path: '',
    loadChildren: () => import('./main/main.routes').then(m => m.mainRoutes),
    canActivate: [AuthGuardService]
  },
  {
    path: 'login',
    loadComponent: () => import('./account/login/login.component').then(m => m.LoginComponent),
  },
  {
    path: 'school/register',
    loadComponent: () => import('./account/school-register/school-register.component').then(m => m.SchoolRegisterComponent),
  },
  {
    path: 'enrollments',
    loadChildren: () => import('./enrollment/enrollment.routes').then(m => m.enrollmentRoutes),
  },
  { path: 'no-school',
    loadComponent: () => import('./account/no-school/no-school.component').then(m => m.NoSchoolComponent) },
];
