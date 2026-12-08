import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { StudentNoteComponent } from './student-note.component';

describe('StudentNoteComponent', () => {
  let component: StudentNoteComponent;
  let fixture: ComponentFixture<StudentNoteComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
    imports: [StudentNoteComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), provideTranslateService()]
})
    .compileComponents();

    fixture = TestBed.createComponent(StudentNoteComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
