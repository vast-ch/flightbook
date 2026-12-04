import { enableProdMode, provideCheckNoChangesConfig, provideZonelessChangeDetection } from '@angular/core';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';

import { AppModule } from './app/app.module';
import { environment } from './environments/environment';

if (environment.production) {
  enableProdMode();
}

platformBrowserDynamic().bootstrapModule(AppModule, {
  applicationProviders: [
    provideZonelessChangeDetection(),
    // Dev mode only (a no-op in production builds): after every change detection,
    // check every component again, OnPush ones included, so a value changed
    // without notifying Angular throws NG0100 instead of just showing stale.
    provideCheckNoChangesConfig({ exhaustive: true }),
  ],
})
  .catch(err => console.error(err));
