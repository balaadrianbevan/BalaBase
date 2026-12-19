  /*
   * CONNECTION HEALTH
   */

  async checkConnection() {
    if (this.closed) {
      return {
        connected: false,
        provider: "BalaBase SQLite",
        version: "1.4.1",
        transactionReady: false,
        durabilityReady: false
      };
    }

    try {
      this.database.prepare("SELECT 1").get();

      const transactionConnection =
        this.transactionAdapter.checkConnection();

      if (!transactionConnection.connected) {
        return {
          connected: false,
          provider: "BalaBase SQLite",
          version: "1.4.1",
          transactionReady: false,
          durabilityReady: false
        };
      }

      const durability =
        verifySQLiteDurability(
          this.database,
          this.durabilityConfiguration.requested
        );

      return {
        connected: true,
        provider: "BalaBase SQLite",
        version: "1.4.1",
        transactionReady:
          this.transactionManager.isAvailable(),
        durabilityReady: durability.valid,
        durability
      };
    } catch (error) {
      return {
        connected: false,
        provider: "BalaBase SQLite",
        version: "1.4.1",
        transactionReady: false,
        durabilityReady: false,
        error: error.message
      };
    }
  }
