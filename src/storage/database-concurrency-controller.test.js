await test(
  "Keep records isolated between users",
  async () => {
    // A different user must not access the first user's collection.
    await assert.rejects(
      () => adapter.listRecords(
        "another-user",
        "concurrency-project",
        collectionId
      ),
      /Collection does not exist/
    );

    // Create a separate collection owned by the second user.
    const otherCollection = await adapter.createCollection(
      "another-user",
      "concurrency-project",
      {
        name: "another_users_records",
        description: "Isolation test collection",
        fields: [
          { name: "name", type: "text" }
        ]
      }
    );

    // The second user's collection must start empty.
    const otherRecords = await adapter.listRecords(
      "another-user",
      "concurrency-project",
      otherCollection.id
    );

    assert.equal(otherRecords.length, 0);

    // The first user's records must remain available to that user.
    const originalRecords = await adapter.listRecords(
      "concurrency-user",
      "concurrency-project",
      collectionId
    );

    assert.equal(
      originalRecords.filter(record =>
        record.name.startsWith("Parallel ")
      ).length,
      6
    );
  }
);
