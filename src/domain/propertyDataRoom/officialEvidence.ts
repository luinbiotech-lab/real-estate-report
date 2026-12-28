/*
 * What may be called '공식확인' (2026-12-28). A person can approve any candidate, so a 'verified' record alone does not
 * mean an official source backs the value: a typed-in (manual) or Excel value approved by a person is '사람 승인'.
 * '공식확인' needs a person's confirmation AND an official source: a public document or a government API.
 * Pure functions over Data Room rows; nothing here writes or changes a stored status.
 */
import type { DataSourceType, DocumentType, PropertyDataSource, PropertyDocument, PropertyVerification } from './types';

const OFFICIAL_SOURCE_TYPES: readonly DataSourceType[] = ['official_document', 'public_api'];
const OFFICIAL_DOCUMENT_TYPES: readonly DocumentType[] = ['building_register', 'land_register', 'land_use_plan', 'registry', 'cadastral_map'];

export const isOfficialSource = (row: Pick<PropertyDataSource, 'sourceType'>) => OFFICIAL_SOURCE_TYPES.includes(row.sourceType);
export const isOfficialDocument = (row: Pick<PropertyDocument, 'documentType'>) => OFFICIAL_DOCUMENT_TYPES.includes(row.documentType);

export interface EvidenceRows {
  documents: PropertyDocument[];
  verifications: PropertyVerification[];
  dataSources: PropertyDataSource[];
}

/**
 * The verified source that decides a field: the latest one that set it, including fields filled by the same approval
 * (㎡ → 평). A system calculation (평 환산) hands over to the source it was calculated from, but only when that is the
 * same original (sourceReference); a calculation from an unapproved or different document stays a calculation.
 */
function decidingSource(fieldKey: string, sources: PropertyDataSource[]): PropertyDataSource | undefined {
  const rows = sources
    .filter((row) => row.verificationStatus === 'verified' && (row.fieldKey === fieldKey
      || (Array.isArray(row.metadata?.explicitFields) && (row.metadata.explicitFields as unknown[]).includes(fieldKey))))
    .sort((a, b) => String(b.createdAt || b.collectedAt).localeCompare(String(a.createdAt || a.collectedAt)));
  if (rows[0]?.sourceType !== 'calculated') return rows[0];
  const origin = rows.find((row) => row.sourceType !== 'calculated');
  return origin && rows[0].sourceReference && origin.sourceReference === rows[0].sourceReference ? origin : rows[0];
}

/** Fields whose current value was confirmed by a person against an official source. Scoped to one property. */
export function officialFieldKeys(propertyId: string, verifications: PropertyVerification[], dataSources: PropertyDataSource[]): Set<string> {
  const sources = dataSources.filter((row) => row.propertyId === propertyId);
  return new Set(verifications
    .filter((row) => row.propertyId === propertyId && row.status === 'verified')
    .map((row) => row.fieldKey)
    .filter((key) => { const source = decidingSource(key, sources); return Boolean(source && isOfficialSource(source)); }));
}

/**
 * How many verified items there are, split by official source or person approval only. One item is counted once:
 * approving a candidate writes both a verification and a source row, which used to be counted as two.
 */
export function verifiedCounts(propertyId: string, rows: EvidenceRows): { official: number; approved: number } {
  const documents = rows.documents.filter((row) => row.propertyId === propertyId);
  const verifications = rows.verifications.filter((row) => row.propertyId === propertyId && row.status === 'verified');
  const sources = rows.dataSources.filter((row) => row.propertyId === propertyId && row.verificationStatus === 'verified');
  const officialFields = officialFieldKeys(propertyId, verifications, sources);
  const items = new Map<string, boolean>();
  const documentIds = new Set(documents.map((row) => row.id));
  const documentOf = (key?: string) => { const id = String(key ?? '').replace(/^document:/, ''); return documentIds.has(id) ? id : ''; };
  const attested = new Set(verifications.map((row) => documentOf(row.fieldKey)).filter(Boolean));
  for (const row of documents) if (row.verificationStatus === 'verified' || attested.has(row.id)) items.set(`document:${row.id}`, isOfficialDocument(row));
  for (const row of verifications) if (!documentOf(row.fieldKey)) items.set(`field:${row.fieldKey}`, officialFields.has(row.fieldKey));
  for (const row of sources) {
    if (row.resourceType === 'document' && documentOf(row.sourceReference)) continue;
    const key = row.fieldKey ? `field:${row.fieldKey}` : `source:${row.id}`;
    if (!items.has(key)) items.set(key, isOfficialSource(row));
  }
  const official = [...items.values()].filter(Boolean).length;
  return { official, approved: items.size - official };
}
