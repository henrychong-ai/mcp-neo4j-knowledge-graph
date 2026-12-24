/**
 * CLI tool for generating embeddings for entities in the knowledge graph
 *
 * Usage:
 *   npm run embeddings:generate              # Generate for all entities without embeddings
 *   npm run embeddings:generate -- --limit 10  # Test with first 10 entities
 *   npm run embeddings:generate -- --force    # Regenerate all embeddings (even if exist)
 *
 * Requirements:
 *   - EMBEDDING_API_KEY or OPENAI_API_KEY environment variable must be set
 *   - Neo4j connection configured (NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD)
 */

import dotenv from 'dotenv';

import { parsePositiveInt, positiveIntEnv } from '../config/numberEnv.js';
import type { IEmbeddingService } from '../embeddings/EmbeddingService.js';
import { EmbeddingServiceFactory } from '../embeddings/EmbeddingServiceFactory.js';
import { prepareEntityText } from '../embeddings/entityText.js';
import { Neo4jStorageProvider } from '../storage/neo4j/Neo4jStorageProvider.js';

interface GenerateEmbeddingsOptions {
  limit?: number;
  force?: boolean;
  batchSize?: number;
}

/**
 * Parse command line arguments
 *
 * @throws On an unknown option or a mistyped number: ignoring either could mean
 *   embedding every entity, which costs money
 */
export function parseArgs(args: string[]): GenerateEmbeddingsOptions {
  const count = (option: string, raw: string | undefined): number => {
    const value = parsePositiveInt(raw);
    if (value === undefined) {
      throw new Error(`${option} needs a whole number above zero, such as ${option} 5`);
    }
    return value;
  };
  const options: GenerateEmbeddingsOptions = {
    batchSize: 10, // Process 10 entities at a time
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--': {
        break;
      }
      case '--limit': {
        options.limit = count('--limit', args[++i]);
        break;
      }
      case '--force': {
        options.force = true;
        break;
      }
      case '--batch-size': {
        options.batchSize = count('--batch-size', args[++i]);
        break;
      }
      case '--help': {
        printHelp();
        process.exit(0);
      }
      default: {
        throw new Error(`Unknown option: ${args[i]} (--help lists the options)`);
      }
    }
  }

  return options;
}

/**
 * Print help message
 */
function printHelp(): void {
  console.log(`
Generate Embeddings CLI Tool

Usage:
  npm run embeddings:generate [options]

Options:
  --limit <n>        Generate embeddings for first N entities only (for testing)
  --force            Regenerate embeddings even if they already exist
  --batch-size <n>   Number of entities to process in each batch (default: 10)
  --help             Show this help message

Environment Variables:
  EMBEDDING_API_KEY  Required, unless OPENAI_API_KEY is set. The other EMBEDDING_*
                     settings work as they do for the server
  NEO4J_URI          Neo4j connection URI (default: bolt://localhost:7687)
  NEO4J_USERNAME     Neo4j username (default: neo4j)
  NEO4J_PASSWORD     Neo4j password

Examples:
  npm run embeddings:generate                    # Generate for all entities
  npm run embeddings:generate -- --limit 5       # Test with 5 entities first
  npm run embeddings:generate -- --force         # Regenerate all
  `);
}

/**
 * Embed one entity as the background jobs do: the same text, read just before it
 * is embedded, and saved only while the version that was read is still live.
 *
 * @returns The entity, or null when it no longer exists
 * @throws When the entity changed while its embedding was generated
 */
async function embedEntity(
  storageProvider: Neo4jStorageProvider,
  embeddingService: IEmbeddingService,
  name: string
): Promise<{ entityType: string } | null> {
  const entity = await storageProvider.getEntity(name);
  if (!entity) {
    return null;
  }
  const vector = await embeddingService.generateEmbedding(prepareEntityText(entity));
  await storageProvider.updateEntityEmbedding(
    name,
    { vector, model: embeddingService.getModelInfo().name, lastUpdated: Date.now() },
    entity.id
  );
  return entity;
}

/**
 * Generate embeddings for entities in the knowledge graph
 */
async function generateEmbeddings(options: GenerateEmbeddingsOptions = {}): Promise<void> {
  console.log('\n🚀 Starting embedding generation...\n');

  // The server's two checks, before anything is opened: a provider is configured,
  // and random vectors never reach a production store.
  if (!EmbeddingServiceFactory.hasEmbeddingProvider()) {
    throw new Error('No embedding provider: set EMBEDDING_API_KEY or OPENAI_API_KEY');
  }
  console.log('🤖 Initializing embedding service...');
  const embeddingService = EmbeddingServiceFactory.createFromEnvironment();
  if (!EmbeddingServiceFactory.shouldWriteEmbeddings(embeddingService)) {
    throw new Error('Refusing to save random embeddings under NODE_ENV=production');
  }
  const modelInfo = embeddingService.getProviderInfo();
  console.log(`   Provider: ${modelInfo.provider}`);
  console.log(`   Model: ${modelInfo.model}`);
  console.log(`   Dimensions: ${modelInfo.dimensions}\n`);

  // Create storage provider
  console.log('📊 Connecting to Neo4j...');
  const storageProvider = new Neo4jStorageProvider({
    config: {
      uri: process.env['NEO4J_URI'] || 'bolt://localhost:7687',
      username: process.env['NEO4J_USERNAME'] || 'neo4j',
      password: process.env['NEO4J_PASSWORD'] || '',
      database: process.env['NEO4J_DATABASE'] || 'neo4j',
      vectorDimensions: positiveIntEnv('NEO4J_VECTOR_DIMENSIONS', 1536),
    },
  });

  try {
    // Query entities
    const whereClause = options.force
      ? 'WHERE e.validTo IS NULL'
      : 'WHERE e.validTo IS NULL AND (e.embedding IS NULL OR size(e.embedding) = 0)';

    const limitClause = options.limit ? `LIMIT ${options.limit}` : '';

    console.log('🔍 Querying entities without embeddings...');
    const query = `
      MATCH (e:Entity)
      ${whereClause}
      RETURN DISTINCT e.name AS name
      ORDER BY name
      ${limitClause}
    `;

    const connectionManager = storageProvider.getConnectionManager();
    const result = await connectionManager.executeQuery(query, {});
    // Names only: the text is read when each entity's turn comes.
    const names = result.records.map(record => String(record.get('name')));

    if (names.length === 0) {
      console.log('✅ All entities already have embeddings!\n');
      await storageProvider.close();
      return;
    }

    console.log(`   Found ${names.length} entities to process\n`);

    // Process in batches
    const batchSize = options.batchSize || 10;
    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < names.length; i += batchSize) {
      const batch = names.slice(i, Math.min(i + batchSize, names.length));
      const batchNum = Math.floor(i / batchSize) + 1;
      const totalBatches = Math.ceil(names.length / batchSize);

      console.log(`📦 Processing batch ${batchNum}/${totalBatches} (${batch.length} entities)...`);

      for (const name of batch) {
        try {
          const entity = await embedEntity(storageProvider, embeddingService, name);
          if (entity === null) {
            console.log(`   ⚠️  Skipping ${name}: deleted since the run started`);
            processed++;
            continue;
          }

          console.log(`   ✅ ${name} (${entity.entityType})`);
          succeeded++;
        } catch (error) {
          console.error(`   ❌ Failed: ${name}`);
          console.error(`      Error: ${error instanceof Error ? error.message : String(error)}`);
          failed++;
        }

        processed++;
      }

      // Progress summary
      const progress = ((processed / names.length) * 100).toFixed(1);
      console.log(`   Progress: ${processed}/${names.length} (${progress}%)\n`);

      // Rate limiting: small delay between batches
      if (i + batchSize < names.length) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }

    // Final summary
    console.log('═══════════════════════════════════════════════════');
    console.log('📊 Embedding Generation Complete!');
    console.log('═══════════════════════════════════════════════════');
    console.log(`   Total processed: ${processed}`);
    console.log(`   ✅ Succeeded: ${succeeded}`);
    if (failed > 0) {
      console.log(`   ❌ Failed: ${failed}`);
      console.log('   Run the command again for an entity that changed during the run.');
    }
    console.log('═══════════════════════════════════════════════════\n');

    // Calculate estimated cost
    const avgTokensPerEntity = 200; // Conservative estimate
    const totalTokens = succeeded * avgTokensPerEntity;
    const costPer1MTokens = 0.02; // text-embedding-3-small
    const estimatedCost = (totalTokens / 1_000_000) * costPer1MTokens;

    console.log(`💰 Estimated cost: $${estimatedCost.toFixed(4)} USD`);
    console.log(`   (${totalTokens.toLocaleString()} tokens × $${costPer1MTokens}/1M tokens)\n`);
  } catch (error) {
    console.error('\n❌ Fatal error:', error);
    process.exit(1);
  } finally {
    await storageProvider.close();
  }
}

// Main execution
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const options = parseArgs(process.argv.slice(2));
    dotenv.config();
    await generateEmbeddings(options);
  } catch (error) {
    console.error(`❌ Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

export { generateEmbeddings };
