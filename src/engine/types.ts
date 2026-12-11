/** The engine's view of the content: IDs, lanes and cloud names only. Display text lives with the content. */

export type Lane = 'edge' | 'services' | 'data' | 'async';
export const LANES: readonly Lane[] = ['edge', 'services', 'data', 'async'];

/** Slots in each lane. */
export const LANE_HEIGHT = 6;

export type Cloud = 'aws' | 'azure' | 'gcp';
export const CLOUDS: readonly Cloud[] = ['aws', 'azure', 'gcp'];

/** A cloud, or 'any' for generic concepts only. */
export type Mode = Cloud | 'any';

export interface ConceptInfo {
  lane: Lane;
  /** Each cloud's short name for the concept, or null where there is no managed service. */
  names: Record<Cloud, string | null>;
}

export interface Catalogue {
  concepts: Readonly<Record<string, ConceptInfo>>;
  /** Concept IDs of the joke decoys. */
  jokes: readonly string[];
}

export interface Need {
  concept: string;
  /** Other concepts an interviewer would accept for this need. */
  alsoAccepted: readonly string[];
}

export interface Wave {
  needs: readonly Need[];
  /** Concept IDs of this wave's own decoys. */
  decoys: readonly string[];
}

export interface Scenario {
  id: string;
  waves: readonly Wave[];
}

export interface Tile {
  /** Unique within a round. A tile that comes back keeps its uid. */
  uid: number;
  concept: string;
  /** The cloud whose name the tile shows; null in Any cloud mode. */
  from: Cloud | null;
}
