import type { Catalogue, Cloud, Lane, Scenario } from '../../src/engine/types';

function concept(lane: Lane, aws: string | null, azure: string | null, gcp: string | null) {
  return { lane, names: { aws, azure, gcp } as Record<Cloud, string | null> };
}

/** A small hand-made catalogue. Names are only for the tests; they are not checked content. */
export const catalogue: Catalogue = {
  concepts: {
    lb: concept('edge', 'ALB', 'App Gateway', 'Cloud LB'),
    api: concept('services', 'ECS', 'Container Apps', 'Cloud Run'),
    idgen: concept('services', null, null, null),
    kv: concept('data', 'DynamoDB', 'Cosmos DB', 'Bigtable'),
    sql: concept('data', 'RDS', 'Azure SQL', 'Cloud SQL'),
    cache: concept('data', 'ElastiCache', 'Azure Cache', 'Memorystore'),
    ratelimit: concept('edge', 'WAF', 'Front Door WAF', 'Cloud Armor'),
    stream: concept('async', 'Kinesis', 'Event Hubs', 'Pub/Sub'),
    search: concept('data', 'OpenSearch', 'AI Search', 'OpenSearch'),
    cdn: concept('edge', 'CloudFront', 'Front Door', 'Cloud CDN'),
    queue: concept('async', 'SQS', 'Service Bus', 'Pub/Sub'),
    k8s: concept('services', 'EKS', 'AKS', 'GKE'),
    graph: concept('data', 'Neptune', null, null),
    blockchain: concept('data', null, null, null),
    rust: concept('services', null, null, null),
  },
  jokes: ['blockchain', 'rust'],
};

/** Four waves: 4 needs, then 2, 2 and 2. */
export const shortener: Scenario = {
  id: 'shortener',
  waves: [
    {
      needs: [
        { concept: 'lb', alsoAccepted: [] },
        { concept: 'api', alsoAccepted: [] },
        { concept: 'idgen', alsoAccepted: [] },
        { concept: 'kv', alsoAccepted: ['sql'] },
      ],
      decoys: ['k8s', 'graph'],
    },
    {
      needs: [
        { concept: 'cache', alsoAccepted: [] },
        { concept: 'ratelimit', alsoAccepted: [] },
      ],
      decoys: ['k8s'],
    },
    {
      needs: [
        { concept: 'stream', alsoAccepted: [] },
        { concept: 'search', alsoAccepted: [] },
      ],
      decoys: ['graph'],
    },
    {
      needs: [
        { concept: 'cdn', alsoAccepted: [] },
        { concept: 'queue', alsoAccepted: [] },
      ],
      decoys: ['k8s'],
    },
  ],
};
