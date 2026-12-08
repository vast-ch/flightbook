import { Routes } from '@angular/router';
import { EnrollmentComponent } from './enrollment.component';

export const enrollmentRoutes: Routes = [
  {
    path: ':token',
    component: EnrollmentComponent
  },
  {
    path: ':token/:payment',
    component: EnrollmentComponent
  }
];
