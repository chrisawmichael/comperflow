import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  ListCompetitionsRequest,
  ListCompetitionsResponse,
  SetTrackingRequest,
  SetTrackingResponse,
} from '@comp-pulse/shared-models';
import type { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class CompetitionApiService {
  private readonly http = inject(HttpClient);

  listCompetitions(request: ListCompetitionsRequest): Observable<ListCompetitionsResponse> {
    return this.http.post<ListCompetitionsResponse>('/api/competitions/list', request);
  }

  setTracking(request: SetTrackingRequest): Observable<SetTrackingResponse> {
    return this.http.post<SetTrackingResponse>('/api/tracking', request);
  }
}
