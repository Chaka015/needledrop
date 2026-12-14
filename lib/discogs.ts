// Shape of one result from Discogs' /database/search endpoint (the fields we use).
export interface DiscogsSearchResult {
  id: number;
  title?: string;
  year?: string;
  cover_image?: string;
  thumb?: string;
  label?: string[];
  genre?: string[];
  format?: string[];
  catno?: string;
  master_id?: number;
}
