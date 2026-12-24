import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { liveDatabaseConfig } from '../../../__test-utils__/liveDatabase.js';

describe('live-database test guard', () => {
  it.each(['bolt://localhost:7687', 'bolt://127.0.0.1:17687', 'bolt://[::1]:7687'])(
    'accepts %s',
    uri => {
      expect(liveDatabaseConfig({ TEST_NEO4J_URI: uri }).uri).toBe(uri);
    }
  );

  it.each([
    'bolt://db.example.com:7687',
    'bolt+s://10.0.0.5:7687',
    'neo4j://localhost:7687',
    'bolt://localhost.example.com:7687',
    'bolt://localhost@db.example.com:7687',
  ])('refuses %s', uri => {
    expect(() => liveDatabaseConfig({ TEST_NEO4J_URI: uri })).toThrow('this machine');
  });

  it('does not fall back to the settings of a real graph', () => {
    expect(() => liveDatabaseConfig({ NEO4J_URI: 'bolt://localhost:7687' })).toThrow(
      'TEST_NEO4J_URI'
    );
  });
});

describe('write lock', () => {
  it('only beginWrite and the embedding update open a transaction themselves', () => {
    const source = readFileSync(
      new URL('../../neo4j/Neo4jStorageProvider.ts', import.meta.url),
      'utf8'
    );
    expect(source.match(/session\.beginTransaction\(this\.txConfig\)/g)).toHaveLength(2);
    expect(source.match(/await this\.beginWrite\(session\)/g)).toHaveLength(12);
  });
});
