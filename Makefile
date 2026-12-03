BASE_URL ?= http://localhost:3333
PROFILE  ?= smoke
K6       ?= k6

.PHONY: app app-down basics fixtures journey dashboard

app:            ## Start the QuickPizza demo API locally (Docker)
	docker compose up -d

app-down:       ## Stop the demo API
	docker compose down

basics:         ## k6 basics walkthrough
	$(K6) run -e BASE_URL=$(BASE_URL) tests/01-basics.js

journey:        ## Full user journey. Usage: make journey PROFILE=load
	$(K6) run -e BASE_URL=$(BASE_URL) -e PROFILE=$(PROFILE) tests/user-journey.js

dashboard:      ## Journey + live web dashboard (http://localhost:5665) + exported dashboard HTML
	K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=reports/user-journey-$(PROFILE)-dashboard.html \
	$(K6) run -e BASE_URL=$(BASE_URL) -e PROFILE=$(PROFILE) tests/user-journey.js

fixtures:       ## setup()/teardown() shared test data example
	$(K6) run -e BASE_URL=$(BASE_URL) tests/02-setup-teardown.js
