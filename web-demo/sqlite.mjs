// Adapt the browser SQLite statements to the small interface used by the pilot.
export function wrapDatabase(database) {
  return {
    exec: sql => database.run(sql),
    close: () => database.close(),
    prepare(sql) {
      function withStatement(args, action) {
        const statement = database.prepare(sql);
        try {
          if (args.length) statement.bind(args);
          return action(statement);
        } finally {
          statement.free();
        }
      }
      return {
        get: (...args) => withStatement(args, statement =>
          statement.step() ? statement.getAsObject() : undefined),
        all: (...args) => withStatement(args, statement => {
          const rows = [];
          while (statement.step()) rows.push(statement.getAsObject());
          return rows;
        }),
        run: (...args) => withStatement(args, statement => {
          statement.step();
          return { changes: database.getRowsModified() };
        }),
      };
    },
  };
}
