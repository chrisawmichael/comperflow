import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { LoadingOverlay, NetworkActivity } from '@comp-pulse/loading';

beforeEach(() => {
  TestBed.configureTestingModule({});
});

describe('NetworkActivity', () => {
  it('is busy until every request in flight has finished', () => {
    const activity = TestBed.inject(NetworkActivity);
    expect(activity.busy()).toBe(false);
    activity.start();
    activity.start();
    expect(activity.busy()).toBe(true);
    activity.finish();
    expect(activity.busy()).toBe(true);
    activity.finish();
    expect(activity.busy()).toBe(false);
  });

  it('stays idle when a finish arrives without a start', () => {
    const activity = TestBed.inject(NetworkActivity);
    activity.finish();
    expect(activity.busy()).toBe(false);
    activity.start();
    expect(activity.busy()).toBe(true);
  });
});

describe('LoadingOverlay', () => {
  let fixture: ComponentFixture<LoadingOverlay>;
  let activity: NetworkActivity;

  const lightbox = (): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector('[data-testid="loading-lightbox"]');

  const render = (): void => {
    TestBed.tick();
    fixture.detectChanges();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    fixture = TestBed.createComponent(LoadingOverlay);
    activity = TestBed.inject(NetworkActivity);
    render();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays hidden while no request is running', () => {
    expect(lightbox()).toBeNull();
  });

  it('shows a spinner lightbox once a request is still running after the delay', () => {
    activity.start();
    render();
    expect(lightbox()).toBeNull();
    vi.advanceTimersByTime(200);
    render();
    expect(lightbox()).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="loading-spinner"]')).not.toBeNull();
  });

  it('hides again when the last request finishes', () => {
    activity.start();
    render();
    vi.advanceTimersByTime(200);
    render();
    expect(lightbox()).not.toBeNull();
    activity.finish();
    render();
    expect(lightbox()).toBeNull();
  });
});
