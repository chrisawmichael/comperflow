import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  CompetitionDetailResponse,
  DashboardStats,
  DedupEventsResponse,
  ReviewCompetitionRequest,
  ReviewCompetitionResponse,
  ReviewQueueRequest,
  ReviewQueueResponse,
} from '@comp-pulse/shared-models';
import type { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class BackofficeApiService {
  private readonly http = inject(HttpClient);

  reviewQueue(request: ReviewQueueRequest = {}): Observable<ReviewQueueResponse> {
    return this.http.post<ReviewQueueResponse>('/api/review/queue', request);
  }

  review(request: ReviewCompetitionRequest): Observable<ReviewCompetitionResponse> {
    return this.http.post<ReviewCompetitionResponse>('/api/review/action', request);
  }

  stats(): Observable<DashboardStats> {
    return this.http.get<DashboardStats>('/api/stats');
  }

  dedupEvents(limit = 20): Observable<DedupEventsResponse> {
    return this.http.get<DedupEventsResponse>(`/api/dedup-events?limit=${limit}`);
  }

  competitionDetail(competitionId: string): Observable<CompetitionDetailResponse> {
    return this.http.get<CompetitionDetailResponse>(`/api/competitions/${competitionId}`);
  }
}
