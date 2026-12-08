import { ApplicationConfig, provideCheckNoChangesConfig, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';
import { HttpClient, HTTP_INTERCEPTORS, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { MAT_ICON_DEFAULT_OPTIONS } from '@angular/material/icon';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { provideTranslateService, TranslateLoader } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';

import { routes } from './app.routes';
import { HttpAuthInterceptor } from './core/interceptor/auth.interceptor';
import { HttpErrorInterceptor } from './core/interceptor/error.interceptor';
import { MatPaginationIntlService } from './core/services/mat-pagination-intl.service';
import { CUSTOM_DATE_FORMATS, CustomDateAdapter } from './shared/date-adapter';

export function createTranslateLoader(http: HttpClient) {
  return new TranslateHttpLoader(http, './assets/i18n/', '.json?v=' + Date.now());
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    // Dev mode only (a no-op in production builds): after every change detection,
    // check every component again, OnPush ones included, so a value changed
    // without notifying Angular throws NG0100 instead of just showing stale.
    provideCheckNoChangesConfig({ exhaustive: true }),
    provideRouter(routes),
    provideAnimations(),
    provideHttpClient(withInterceptorsFromDi()),
    { provide: HTTP_INTERCEPTORS, useClass: HttpAuthInterceptor, multi: true },
    { provide: HTTP_INTERCEPTORS, useClass: HttpErrorInterceptor, multi: true },
    // One TranslateService for the whole app, with the HTTP loader: the lazy modules used to
    // create their own, and the ones without a loader could not load a language.
    provideTranslateService({
      loader: {
        provide: TranslateLoader,
        useFactory: createTranslateLoader,
        deps: [HttpClient]
      }
    }),
    DatePipe,
    { provide: MAT_ICON_DEFAULT_OPTIONS, useValue: { fontSet: 'material-symbols-outlined' } },
    // Formerly SharedModule's providers, which every lazy module imported.
    { provide: MAT_DATE_FORMATS, useValue: CUSTOM_DATE_FORMATS },
    { provide: DateAdapter, useClass: CustomDateAdapter, deps: [MAT_DATE_LOCALE, MAT_DATE_FORMATS] },
    { provide: MatPaginatorIntl, useClass: MatPaginationIntlService }
  ]
};
