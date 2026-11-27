import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  CompetitionDetailResponse,
  DashboardStats,
  DeleteCompetitionRequest,
  DeleteCompetitionResponse,
  ReviewCompetitionRequest,
  ReviewCompetitionResponse,
  ReviewQueueRequest,
  ReviewQueueResponse,
  TermsReadRequest,
  TermsReadResponse,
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

  deleteCompetition(request: DeleteCompetitionRequest): Observable<DeleteCompetitionResponse> {
    return this.http.post<DeleteCompetitionResponse>('/api/review/delete', request);
  }

  /** Asks the model what a listing's terms and conditions say. Saves nothing. */
  readTerms(request: TermsReadRequest): Observable<TermsReadResponse> {
    return this.http.post<TermsReadResponse>('/api/review/read-terms', request);
  }
  stats(): Observable<DashboardStats> {
    return this.http.get<DashboardStats>('/api/stats');
  }

  competitionDetail(competitionId: string): Observable<CompetitionDetailResponse> {
    return this.http.get<CompetitionDetailResponse>(`/api/competitions/${competitionId}`);
  }
}
