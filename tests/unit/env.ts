// Unit tests never touch a database; this only keeps modules that read the environment importable.
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
process.env['DATABASE_URL'] ??= 'postgresql://unit-tests-never-connect@localhost:1/none';
