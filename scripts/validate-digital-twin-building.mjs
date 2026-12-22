import { readFileSync } from 'node:fs';

const wall = readFileSync('src/services/wallModelService.ts', 'utf8');
const wallJunction = readFileSync('src/services/wallJunctionService.ts', 'utf8');
const wallMerge = readFileSync('src/services/wallGeometryMergeService.ts', 'utf8');
const openingCut = readFileSync('src/services/openingCutService.ts', 'utf8');
const openingBoolean = readFileSync('src/services/openingBooleanEligibilityService.ts', 'utf8');
const floorPlacement = readFileSync('src/services/floorPlacementService.ts', 'utf8');
const slabGeometry = readFileSync('src/services/slabGeometryService.ts', 'utf8');
const slabCore = readFileSync('src/services/slabCoreAlignmentService.ts', 'utf8');
const verticalCore = readFileSync('src/services/verticalCoreService.ts', 'utf8');
const buildingStack = readFileSync('src/services/buildingStackService.ts', 'utf8');
const operationPlan = readFileSync('src/services/geometryOperationPlanService.ts', 'utf8');
const operationPreview = readFileSync('src/services/geometryOperationPreviewService.ts', 'utf8');
const geometryEngine = readFileSync('src/services/geometryEngineService.ts', 'utf8');
const remoteInspection = readFileSync('src/services/remoteInspectionService.ts', 'utf8');
const twinPackage = readFileSync('src/services/digitalTwinPackageService.ts', 'utf8');
const twinPage = readFileSync('src/pages/DigitalTwinWorkspacePage.tsx', 'utf8');
const wallPanel = readFileSync('src/components/WallModelPanel.tsx', 'utf8');
const wallJunctionPanel = readFileSync('src/components/WallJunctionPanel.tsx', 'utf8');
const openingCutPanel = readFileSync('src/components/OpeningCutPanel.tsx', 'utf8');
const floorPanel = readFileSync('src/components/FloorPlacementPanel.tsx', 'utf8');
const slabPanel = readFileSync('src/components/SlabGeometryPanel.tsx', 'utf8');
const corePanel = readFileSync('src/components/VerticalCorePanel.tsx', 'utf8');
const stackPanel = readFileSync('src/components/BuildingStackPanel.tsx', 'utf8');
const readinessPanel = readFileSync('src/components/BuildingGeometryReadinessPanel.tsx', 'utf8');

if (!wall.includes("review.decision === 'approved' && review.semantic === 'wall'") || !wall.includes('wallThicknessReviews') || !wall.includes('saveWallThicknessReview')) throw new Error('Reviewed wall thickness flow is incomplete.');
if (!wallJunction.includes("status: 'reviewed_wall_junction_candidate'") || !wallJunction.includes('geometryMerged: false') || !wallJunction.includes('toleranceM = 0.05')) throw new Error('Reviewed wall junction candidate safety flow is incomplete.');
if (!wallMerge.includes("strategy: eligible ? 'endpoint_snap_candidate' : 'review_required'") || !wallMerge.includes('mergeApplied: false') || !wallMerge.includes('maxThicknessDeltaM')) throw new Error('Wall geometry merge eligibility flow is incomplete.');
if (!openingCut.includes("status: 'reviewed_cut_candidate'") || !openingCut.includes('booleanApplied: false')) throw new Error('Opening cut candidate safety gate is incomplete.');
if (!openingBoolean.includes('OpeningBooleanEligibility') || !openingBoolean.includes('booleanApplied: false') || !openingBoolean.includes('blockedSegments')) throw new Error('Opening boolean eligibility gate is incomplete.');
if (!floorPlacement.includes("status: 'verified'") || !floorPlacement.includes('slabThicknessM') || !floorPlacement.includes("resourceType: 'digital_twin_floor_placement'")) throw new Error('Floor placement/slab provenance is incomplete.');
if (!slabGeometry.includes("status: 'reviewed_room_footprint_slab_candidate'") || !slabGeometry.includes('mergedFloorSlab: false') || !slabGeometry.includes('productionSlabReady: false')) throw new Error('Reviewed slab polygon candidate safety flow is incomplete.');
if (!slabCore.includes('SlabCoreOpeningCandidate') || !slabCore.includes('openingApplied: false') || !slabCore.includes('intersectsReviewedSlab')) throw new Error('Slab/core opening alignment flow is incomplete.');
if (!verticalCore.includes("review.decision === 'approved' && (review.semantic === 'stair' || review.semantic === 'elevator')") || !verticalCore.includes('verticalCoreReviews') || !verticalCore.includes("resourceType: 'digital_twin_vertical_core'")) throw new Error('Reviewed stair/elevator vertical core flow is incomplete.');
if (!verticalCore.includes('productionConnectivityReady: false') || !verticalCore.includes('alignmentStatus: sorted.length >= 2')) throw new Error('Vertical core alignment safety gate is incomplete.');
if (!buildingStack.includes("BUILDING_STACK_VERSION = 'daon-building-stack-v1'") || !buildingStack.includes('productionModelReady: false') || !buildingStack.includes('buildingStackToObj')) throw new Error('Multi-floor building stack export is incomplete.');
if (!buildingStack.includes('NOT FOR CONSTRUCTION / NOT PRODUCTION BIM') || !buildingStack.includes('openingBooleanApplied=false')) throw new Error('Building stack export safety guard is missing.');
if (!operationPlan.includes("schemaVersion: 'daon-geometry-operation-plan-v1'") || !operationPlan.includes("type: 'wall_endpoint_snap'") || !operationPlan.includes("type: 'wall_union_miter'") || !operationPlan.includes("type: 'opening_boolean'") || !operationPlan.includes("type: 'slab_core_boolean'") || !operationPlan.includes("type: 'floor_stack_publish'")) throw new Error('Geometry operation plan sequence is incomplete.');
if (!operationPlan.includes('executableNow: false') || !operationPlan.includes('applied: false')) throw new Error('Geometry operation plan must remain non-mutating before explicit execution engine.');
if (!operationPreview.includes("schemaVersion: 'daon-geometry-operation-preview-v1'") || !operationPreview.includes('buildSnappedWallPreview') || !operationPreview.includes('buildOpeningCutterPreviews') || !operationPreview.includes('buildSlabCoreCutterPreviews')) throw new Error('Geometry operation preview package is incomplete.');
if (!operationPreview.includes('geometryMutated: false') || !operationPreview.includes('booleanApplied: false') || !operationPreview.includes('previewOnly: true')) throw new Error('Geometry preview must remain non-mutating/non-boolean.');
if (!geometryEngine.includes("mode: 'preview_only'") || !geometryEngine.includes('wallUnionMiter: false') || !geometryEngine.includes('openingBoolean: false') || !geometryEngine.includes('slabCoreBoolean: false') || !geometryEngine.includes('productionExport: false')) throw new Error('Geometry engine provider boundary must default to preview-only/non-mutating capabilities.');
if (!geometryEngine.includes('assertMutationEngineConfigured') || !geometryEngine.includes('mutationApplied: false')) throw new Error('Geometry mutation engine guard is missing.');
if (!remoteInspection.includes("REMOTE_INSPECTION_VERSION = 'daon-remote-inspection-v1'") || !remoteInspection.includes('buildRemoteInspectionHtml') || !remoteInspection.includes('productionReady: false')) throw new Error('Multi-floor remote inspection package/html is incomplete.');
// DAON-020 (12/21): the shared HTML viewer writes floor labels, operation types and blocker text with innerHTML.
// Every interpolated value must go through the in-page H() escaper, and a raw value concatenation must fail here.
{
  const script = remoteInspection.slice(remoteInspection.indexOf('<script>'));
  if (!script.includes('function H(v)')) throw new Error('Remote inspection viewer must define the H() HTML escaper.');
  for (const raw of ["'+f.floorLabel+'", "'+s.type+'", "'+s.status+'", "'<li>'+v+'</li>'", "'+(s.floorLabel||'BUILDING')+'"]) {
    if (script.includes(raw)) throw new Error(`Remote inspection viewer inserts an unescaped value into innerHTML: ${raw}`);
  }
}
if (!remoteInspection.includes('operationPlan') || !remoteInspection.includes('Geometry Operation Plan') || !remoteInspection.includes('operationEligibleCount')) throw new Error('Remote inspection must expose geometry operation plan/readiness.');
if (!twinPackage.includes('wallGeometryMergeEligible') || !twinPackage.includes('openingBooleanEligible') || !twinPackage.includes('slabCoreAligned')) throw new Error('Twin handoff readiness is missing merge/boolean/slab-core eligibility signals.');
if (!twinPackage.includes('wallMergeEligibility') || !twinPackage.includes('openingBooleanEligibility') || !twinPackage.includes('slabCoreAlignment') || !twinPackage.includes('productionMeshReady: false')) throw new Error('Twin handoff geometry eligibility payload is incomplete.');
if (!wallPanel.includes('Wall Model / 벽 두께 검증') || !wallPanel.includes('자동 추정값만으로 벽 두께를 확정하지 않습니다')) throw new Error('Wall Human Review UI is incomplete.');
if (!wallJunctionPanel.includes('Wall Junction / 벽체 접합 후보') || !wallJunctionPanel.includes('geometryMerged=false')) throw new Error('Wall junction review UI is incomplete.');
if (!openingCutPanel.includes('Opening Cut / 문·창 절삭 후보') || !openingCutPanel.includes('Boolean 미적용')) throw new Error('Opening cut review UI is incomplete.');
if (!floorPanel.includes('Floor Stack / 층 배치·슬래브') || !floorPanel.includes('자동 추정하지 않습니다')) throw new Error('Floor placement/slab Human Review UI is incomplete.');
if (!slabPanel.includes('Slab Geometry / 슬래브 형상 후보') || !slabPanel.includes('productionSlabReady=false')) throw new Error('Slab geometry review UI is incomplete.');
if (!corePanel.includes('Vertical Core / 계단·엘리베이터 층간 연결') || !corePanel.includes('자동 연결은 하지 않습니다') || !corePanel.includes('production connectivity')) throw new Error('Vertical core Human Review UI is incomplete.');
if (!stackPanel.includes('Multi-floor Building Model / 층간 Stack') || !stackPanel.includes('Building OBJ') || !stackPanel.includes('Building JSON') || !stackPanel.includes('BuildingGeometryReadinessPanel')) throw new Error('Multi-floor building stack/remote inspection viewer is incomplete.');
if (!stackPanel.includes('Geometry Operation Plan / 실행 전 Manifest') || !stackPanel.includes('Operation Plan JSON')) throw new Error('Geometry operation plan UI/export is incomplete.');
if (!stackPanel.includes('Geometry Engine / 비파괴 Dry Run') || !stackPanel.includes('Dry Run JSON') || !stackPanel.includes('Production Candidate 승격')) throw new Error('Geometry engine capability/dry-run UI is incomplete.');
if (!readinessPanel.includes('Geometry Readiness · Remote Inspection') || !readinessPanel.includes('Remote Inspection HTML') || !readinessPanel.includes('BOOLEAN ELIGIBLE') || !readinessPanel.includes('MERGE READY')) throw new Error('Geometry readiness/remote inspection UI is incomplete.');
for (const component of ['WallModelPanel', 'WallJunctionPanel', 'OpeningCutPanel', 'FloorPlacementPanel', 'SlabGeometryPanel', 'VerticalCorePanel', 'BuildingStackPanel']) if (!twinPage.includes(component)) throw new Error(`Digital Twin Workspace missing ${component}.`);

console.log('DA:ON geometry engine boundary + dry run + production mutation + operation plan + remote inspection integrity: PASS');

// Keep URL/property-switch regressions in the existing CI Digital Twin validation step.
await import('./repro-digital-twin-url-property-sync.mjs');
