import { Routes } from '@angular/router';
import { MainComponent } from './main.component';
import { startPageGuard } from '../core/services/start-page.guard';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { MatPaginationIntlService } from '../core/services/mat-pagination-intl.service';

export const mainRoutes: Routes = [
  {
    path: '',
    component: MainComponent,
    // Here, not in app.config.ts: importing the paginator there would put it, with the select and
    // form field it uses, into the initial bundle. Every paginator is on a page under this route.
    providers: [{ provide: MatPaginatorIntl, useClass: MatPaginationIntlService }],
    children: [
      { path: '', pathMatch: 'full', canActivate: [startPageGuard], children: [] },
      { path: 'students', loadComponent: () => import('./pages/students/students.component').then(m => m.StudentsComponent) },
      { path: 'tandem-pilots', loadComponent: () => import('./pages/tandem-pilots/tandem-pilots.component').then(m => m.TandemPilotsComponent) },
      { path: 'appointments', pathMatch: 'full', loadComponent: () => import('./pages/appointments/appointments.component').then(m => m.AppointmentsComponent) },
      { path: 'configuration', pathMatch: 'full', loadComponent: () => import('./pages/configuration/configuration.component').then(m => m.ConfigurationComponent) }
    ]
  }
];
