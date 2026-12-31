package main

import (
	"flag"
	"os"
	"os/exec"
	"testing"
)

// The app's own tests that need a full Postgres. They find its address in TEST_DATABASE_URL, and need "npm ci" first.

var inBrowser = flag.Bool("browser", false, "also click through the site in a browser, which builds the app first")

// The driver the live site uses, and many people using one invite at the same moment. "npm run check" uses another
// driver, inside Node, with one connection. The files take turns, because they share this database, and some tests
// look at every connection to it.
func TestAppDriver(t *testing.T) {
	runForTheApp(t, "vitest", "run", "--no-file-parallelism", "lib/db/driver.test.ts", "lib/invites/race.test.ts")
}

// Signing in, choosing a name and logging a film. "npm run test:account" runs it.
func TestAppAccounts(t *testing.T) {
	if !*inBrowser {
		t.Skip("run it with: npm run test:account")
	}
	runForTheApp(t, "playwright", "test", "--config", "playwright.account.config.ts")
}

func runForTheApp(t *testing.T, command ...string) {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "npx", command...)
	cmd.Dir = ".."
	cmd.Env = append(os.Environ(), "TEST_DATABASE_URL="+migratedDatabase(t).Config().ConnString())
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
