import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  AddCommentRequest,
  CompetitionComment,
  CompetitionDetailResponse,
  CompetitionsSummaryRequest,
  CompetitionsSummaryResponse,
  ListCompetitionsRequest,
  ListCompetitionsResponse,
  ReportCompetitionRequest,
  ReportCompetitionResponse,
  SetTrackingRequest,
  SetTrackingResponse,
} from '@comperflow/shared-models';
import type { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class CompetitionApiService {
  private readonly http = inject(HttpClient);

  listCompetitions(request: ListCompetitionsRequest): Observable<ListCompetitionsResponse> {
    return this.http.post<ListCompetitionsResponse>('/api/competitions/list', request);
  }

  competitionsSummary(request: CompetitionsSummaryRequest): Observable<CompetitionsSummaryResponse> {
    return this.http.post<CompetitionsSummaryResponse>('/api/competitions/summary', request);
  }
  setTracking(request: SetTrackingRequest): Observable<SetTrackingResponse> {
    return this.http.post<SetTrackingResponse>('/api/tracking', request);
  }

  competitionDetail(competitionId: string): Observable<CompetitionDetailResponse> {
    return this.http.get<CompetitionDetailResponse>(`/api/competitions/${competitionId}`);
  }

  /** Signs the caller in on the server: the API takes the author from the token, not the body. */
  addComment(request: AddCommentRequest): Observable<CompetitionComment> {
    return this.http.post<CompetitionComment>('/api/comments', request);
  }

  reportCompetition(request: ReportCompetitionRequest): Observable<ReportCompetitionResponse> {
    return this.http.post<ReportCompetitionResponse>('/api/reports', request);
  }
}
