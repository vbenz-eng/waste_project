(function () {
  "use strict";

  const app = document.getElementById("app");
  const toast = document.getElementById("toast");
  let csrfToken = "";
  const roleNames = {
    resident: "Resident",
    driver: "Collection Driver",
    county: "County Admin",
    system: "System Admin"
  };
  const roleMenus = {
    resident: [
      ["dashboard", "⌂", "Overview"],
      ["bins", "▦", "Nearby bins"],
      ["reports", "◉", "My reports"]
    ],
    driver: [
      ["dashboard", "⌂", "Overview"],
      ["routes", "⌖", "Collection route"],
      ["reports", "◉", "Resident reports"]
    ],
    county: [
      ["dashboard", "⌂", "Overview"],
      ["bins", "▦", "Bins & approvals"],
      ["reports", "◉", "Reports"]
    ],
    system: [
      ["dashboard", "⌂", "Overview"],
      ["bins", "▦", "Bin management"],
      ["reports", "◉", "Reports"],
      ["users", "♙", "User accounts"],
      ["settings", "⚙", "System settings"]
    ]
  };
  const routeDefaults = [
    { traffic: "Good", weather: "Clear", road: "Passable" },
    { traffic: "Jam", weather: "Light rain", road: "Passable" },
    { traffic: "Good", weather: "Heavy rain", road: "Slippery" },
    { traffic: "Not passable", weather: "Clear", road: "Muddy" },
    { traffic: "Good", weather: "Clear", road: "Passable" },
    { traffic: "Jam", weather: "Light rain", road: "Passable" },
    { traffic: "Good", weather: "Clear", road: "Passable" },
    { traffic: "Good", weather: "Clear", road: "Passable" }
  ];
  const reportedFillLevels = {
    overflow: { label: "Overflowing", percentage: 80 },
    half: { label: "About half full", percentage: 50 },
    low: { label: "Empty / less than half", percentage: 25 }
  };
  let state = { bins: [], reports: [], users: [], drivers: [] };
  let currentUser = null;
  let currentPage = "dashboard";
  let toastTimer;

  function normalizeUser(user) {
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.name || user.username
    };
  }

  function normalizeCollectionPoint(point, index) {
    return {
      id: point.id,
      name: point.name,
      area: point.area,
      fill: point.fill_percentage,
      status: point.status,
      assignedDriverId: point.assigned_driver,
      assignedTo: point.assigned_driver_name || "Unassigned",
      route: routeDefaults[index % routeDefaults.length]
    };
  }

  function normalizeReport(report) {
    const fillKey = { 80: "overflow", 50: "half", 25: "low" }[report.reported_fill_percentage];
    return {
      id: report.id,
      title: report.title,
      location: report.location,
      description: report.description,
      reporter: report.reporter,
      reporterName: report.reporter_name,
      status: report.status,
      createdAt: report.created_at,
      binId: report.collection_point,
      fillLevel: fillKey || "",
      reportedPercentage: report.reported_fill_percentage
    };
  }

  async function apiRequest(path, options) {
    const config = Object.assign({ credentials: "same-origin" }, options || {});
    const method = String(config.method || "GET").toUpperCase();
    const headers = Object.assign({}, config.headers || {});
    if (config.body && typeof config.body !== "string") {
      headers["Content-Type"] = "application/json";
      config.body = JSON.stringify(config.body);
    }
    if (["POST", "PATCH", "PUT", "DELETE"].includes(method) && csrfToken) {
      headers["X-CSRFToken"] = csrfToken;
    }
    config.headers = headers;

    const response = await fetch(path, config);
    const responseText = await response.text();
    let data = null;
    if (responseText && (response.headers.get("content-type") || "").includes("application/json")) {
      data = JSON.parse(responseText);
    } else if (response.ok && response.status !== 204) {
      throw new Error("The server returned an unexpected response.");
    }
    if (!response.ok) {
      let message = data && data.detail;
      if (!message && data && typeof data === "object") {
        const firstError = Object.values(data)[0];
        message = Array.isArray(firstError) ? firstError.join(" ") : firstError;
      }
      const requestError = new Error(message || "The server returned an error (" + response.status + ").");
      requestError.status = response.status;
      throw requestError;
    }
    return data;
  }

  async function loadRemoteState() {
    const requests = [
      apiRequest("/api/collection-points/"),
      apiRequest("/api/reports/")
    ];
    if (currentUser.role === "county" || currentUser.role === "system") {
      requests.push(apiRequest("/api/drivers/"));
    } else {
      requests.push(Promise.resolve([]));
    }
    if (currentUser.role === "system") {
      requests.push(apiRequest("/api/users/"));
    } else {
      requests.push(Promise.resolve([]));
    }
    const results = await Promise.all(requests);
    state.bins = results[0].map(normalizeCollectionPoint);
    state.reports = results[1].map(normalizeReport);
    state.drivers = results[2];
    state.users = results[3].map(normalizeUser);
  }

  async function reloadAndRender(message) {
    await loadRemoteState();
    render();
    if (message) showToast(message);
  }

  function handleRequestError(error) {
    showToast(error.message || "The request failed.", true);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[character];
    });
  }

  function showToast(message, isError) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.className = "toast visible" + (isError ? " error" : "");
    toastTimer = window.setTimeout(function () {
      toast.className = "toast";
    }, 3200);
  }

  function dateLabel(isoDate) {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return "Recently";
    return date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function initials(name) {
    return String(name).split(/\s+/).slice(0, 2).map(function (part) {
      return part.charAt(0);
    }).join("").toUpperCase();
  }

  function priority(bin) {
    if (bin.fill >= 80) return "critical";
    if (bin.fill > 60) return "high";
    return "good";
  }

  function priorityLabel(bin) {
    if (hasOpenReport(bin)) return bin.fill > 60 ? "Reported · High" : "Reported";
    if (bin.fill > 60) return "High";
    return "Normal";
  }

  function reportMatchesBin(report, bin) {
    const location = String(report.location || "").trim().toLowerCase();
    return report.binId === bin.id ||
      location === String(bin.name || "").trim().toLowerCase() ||
      location === String(bin.area || "").trim().toLowerCase();
  }

  function hasOpenReport(bin) {
    return state.reports.some(function (report) {
      return report.status === "open" && reportMatchesBin(report, bin);
    });
  }

  function routeSafety(bin) {
    const route = bin.route || {};
    if (route.traffic === "Not passable" || route.road === "Muddy") return "not-passable";
    if (route.traffic === "Jam" || route.weather === "Heavy rain" || route.road === "Slippery") return "alternative";
    return "safe";
  }

  function routeSafetyLabel(safety) {
    if (safety === "not-passable") return "Not passable";
    if (safety === "alternative") return "Use alternative";
    return "Safe";
  }

  function visibleReports() {
    return currentUser.role === "resident"
      ? state.reports.filter(function (report) { return report.reporter === currentUser.username; })
      : state.reports;
  }

  function activeBins() {
    return state.bins.filter(function (bin) { return bin.status === "approved"; });
  }

  function sortedBins() {
    return activeBins().slice().sort(function (a, b) {
      const reportPriority = Number(hasOpenReport(b)) - Number(hasOpenReport(a));
      if (reportPriority !== 0) return reportPriority;
      const scoreA = (a.fill > 60 ? 1 : 0) * 1000 + a.fill;
      const scoreB = (b.fill > 60 ? 1 : 0) * 1000 + b.fill;
      return scoreB - scoreA;
    });
  }

  function render() {
    if (!state) return;
    if (!currentUser) {
      renderLogin();
      bindPageEvents();
      return;
    }
    const menu = roleMenus[currentUser.role];
    if (!menu.some(function (item) { return item[0] === currentPage; })) currentPage = "dashboard";
    const pageTitle = menu.find(function (item) { return item[0] === currentPage; })[2];
    app.innerHTML =
      '<div class="app-shell">' +
        '<aside class="sidebar">' +
          '<div class="brand"><span class="brand-mark">♻</span><div><div class="brand-name">Kisii Clean City</div><div class="brand-caption">Smart waste operations</div></div></div>' +
          '<div class="workspace-label">Workspace</div>' +
          '<nav class="nav-list" aria-label="Main navigation">' +
            menu.map(function (item) {
              return '<button class="nav-link ' + (currentPage === item[0] ? "active" : "") + '" data-page="' + item[0] + '"><span class="nav-icon">' + item[1] + '</span>' + item[2] + '</button>';
            }).join("") +
          '</nav>' +
          '<div class="sidebar-bottom">' +
            '<div class="demo-note"><strong>Server connected</strong>Accounts and waste-management records are stored in the Django backend. Traffic and weather remain simulated.</div>' +
            '<div class="profile"><span class="avatar">' + escapeHtml(initials(currentUser.name)) + '</span><div class="profile-copy"><div class="profile-name">' + escapeHtml(currentUser.name) + '</div><div class="profile-role">' + escapeHtml(roleNames[currentUser.role]) + '</div></div><button class="logout" data-action="logout" aria-label="Log out">Log out</button></div>' +
          '</div>' +
        '</aside>' +
        '<section class="main-area">' +
          '<header class="topbar"><div class="breadcrumb">Kisii County&nbsp; / &nbsp;<strong>' + escapeHtml(pageTitle) + '</strong></div><div class="topbar-right"><span class="live-label"><span class="live-dot"></span> Backend connected</span><span class="date-label">' + escapeHtml(new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })) + '</span></div></header>' +
          '<div class="page-content">' + renderPage() + '</div>' +
        '</section>' +
      '</div>';
    bindPageEvents();
  }

  function renderLogin(errorMessage) {
    app.innerHTML =
      '<div class="login-screen">' +
        '<section class="login-visual">' +
          '<div class="login-brand"><span class="brand-mark">♻</span> Kisii Clean City</div>' +
          '<div class="login-copy"><div class="login-kicker">Cleaner streets start together</div><h1>A smarter way to keep Kisii clean.</h1><p>One shared view for residents, collection teams and county operations. Report issues, prioritize pickups and keep neighborhoods moving.</p><div class="login-points"><span class="login-point">♧&nbsp; Community reports</span><span class="login-point">⌖&nbsp; Smarter collections</span><span class="login-point">▦&nbsp; Bin monitoring</span></div></div>' +
          '<div class="login-foot">Kisii Town waste management&nbsp; · &nbsp;Django backend</div>' +
        '</section>' +
        '<section class="login-pane"><div class="login-card"><div class="eyebrow">Welcome back</div><h2>Sign in to your workspace</h2><p class="login-intro">Use the username and password for your backend account.</p>' +
          '<form class="login-form" id="login-form">' +
            '<div class="field"><label for="username">Username</label><input id="username" name="username" autocomplete="username" placeholder="Enter your username" required></div>' +
            '<div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required></div>' +
            '<p class="login-error" id="login-error">' + escapeHtml(errorMessage || "") + '</p>' +
            '<button class="button" type="submit">Sign in <span aria-hidden="true">→</span></button>' +
          '</form>' +
        '</div></section>' +
      '</div>';
    document.getElementById("login-form").addEventListener("submit", handleLogin);
  }

  async function handleLogin(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");
    try {
      const csrf = await apiRequest("/api/auth/csrf/");
      csrfToken = csrf.csrfToken;
      const result = await apiRequest("/api/auth/login/", {
        method: "POST",
        body: { username: username, password: password }
      });
      csrfToken = result.csrfToken;
      currentUser = normalizeUser(result.user);
      currentPage = "dashboard";
      await loadRemoteState();
      render();
    } catch (error) {
      const loginError = document.getElementById("login-error");
      if (loginError) {
        loginError.textContent = error.status === 401
          ? "Those sign-in details did not match."
          : error.message || "Could not connect to the backend.";
      }
    }
  }

  function renderPage() {
    if (currentPage === "bins") return renderBinsPage();
    if (currentPage === "reports") return renderReportsPage();
    if (currentPage === "routes") return renderRoutesPage();
    if (currentPage === "users") return renderUsersPage();
    if (currentPage === "settings") return renderSettingsPage();
    return renderDashboard();
  }

  function renderDashboard() {
    const role = currentUser.role;
    const openReports = state.reports.filter(function (report) { return report.status === "open"; });
    const pendingBins = state.bins.filter(function (bin) { return bin.status === "pending"; });
    const highBins = sortedBins().filter(function (bin) { return bin.fill > 60; });
    const priorityBins = sortedBins().filter(function (bin) { return bin.fill > 60 || hasOpenReport(bin); });
    const criticalBins = activeBins().filter(function (bin) { return bin.fill >= 80; });
    let title = "Good day, " + currentUser.name.split(" ")[0] + ".";
    let subtitle = "Here is your Kisii Town waste operations snapshot.";
    let stats;
    if (role === "resident") {
      const ownOpen = visibleReports().filter(function (report) { return report.status === "open"; }).length;
      stats = [
        ["Nearby collection points", activeBins().length, "Across Kisii Town", "▦"],
        ["Bins needing attention", priorityBins.length, "High fill or open resident report", "↗"],
        ["Your open reports", ownOpen, "Awaiting collection team", "◉"],
        ["Resolved reports", visibleReports().filter(function (report) { return report.status === "resolved"; }).length, "Thanks for helping out", "✓"]
      ];
    } else if (role === "driver") {
      stats = [
        ["Stops on your route", sortedBins().length, "Kisii Town collection points", "⌖"],
        ["Priority collections", priorityBins.length, "High fill or open resident report", "↗"],
        ["Open resident reports", openReports.length, "Ready for review", "◉"],
        ["Route alerts", sortedBins().filter(function (bin) { return routeSafety(bin) !== "safe"; }).length, "Check conditions before travel", "△"]
      ];
    } else {
      stats = [
        ["Active collection points", activeBins().length, "Approved bins", "▦"],
        ["High-fill bins", highBins.length, "Above 60% · prioritize pickup", "↗"],
        ["Open resident reports", openReports.length, "Requiring follow-up", "◉"],
        ["Bins awaiting approval", pendingBins.length, "County review queue", "✓"]
      ];
      if (role === "system") stats[3] = ["Registered accounts", state.users.length, "Across all four roles", "♙"];
    }
    const leadBins = role === "resident"
      ? activeBins().slice().sort(function (a, b) {
        const reportPriority = Number(hasOpenReport(b)) - Number(hasOpenReport(a));
        return reportPriority || a.fill - b.fill;
      }).slice(0, 5)
      : sortedBins().slice(0, 5);
    const activityItems = openReports.slice().sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); }).slice(0, 3);
    let quickPanel = role === "resident"
      ? '<div class="notice-card"><div class="notice-title">See something that needs attention?</div><div class="notice-body">Let the collection team know about overflowing bins or illegal dumping in your neighborhood.</div><button class="panel-link" data-page="reports">Submit a report&nbsp; →</button></div><div class="notice-card amber"><div class="notice-title">A community effort</div><div class="notice-body">Your local reports help the county prioritize collection and keep shared spaces clean.</div></div>'
      : role === "driver"
        ? '<div class="notice-card amber"><div class="notice-title">Route conditions are simulated</div><div class="notice-body">Check the traffic, weather and road-condition badges before travelling. This demo does not use live GPS or traffic data.</div></div><div class="notice-card"><div class="notice-title">Collection priority</div><div class="notice-body">Open resident reports are prioritized alongside bins above 60% fill. Marking a bin collected resets its fill level and resolves reports at that location.</div><button class="panel-link" data-page="routes">Open collection route&nbsp; →</button></div>'
        : '<div class="notice-card amber"><div class="notice-title">Items for your attention</div><div class="notice-body">' + (pendingBins.length ? pendingBins.length + ' bin proposal(s) are waiting for approval.' : 'No new bin proposals are waiting for approval.') + '</div><button class="panel-link" data-page="bins">Review bin management&nbsp; →</button></div><div class="notice-card"><div class="notice-title">Community reports</div><div class="notice-body">' + openReports.length + ' open report(s) have been submitted across Kisii Town.</div><button class="panel-link" data-page="reports">Review reports&nbsp; →</button></div>';
    if (role === "county" || role === "system") {
        quickPanel = '<div class="notice-card ' + (criticalBins.length ? "red" : "") + '"><div class="notice-title">' + (criticalBins.length ? "High-fill alert · 80%+" : "High-fill alerts") + '</div><div class="notice-body">' + (criticalBins.length ? criticalBins.length + ' bin(s) reached 80% and need urgent collection: ' + criticalBins.map(function (bin) { return escapeHtml(bin.name); }).join(", ") + "." : "No bins have reached the 80% high-alert threshold.") + '</div><button class="panel-link" data-page="bins">Review bin levels&nbsp; →</button></div>' + quickPanel;
    }
    return '<div class="page-heading"><div><div class="eyebrow">' + escapeHtml(roleNames[role]) + ' workspace</div><h1>' + escapeHtml(title) + '</h1><p class="page-subtitle">' + escapeHtml(subtitle) + '</p></div></div>' +
      '<div class="stats-grid">' + stats.map(function (stat) {
        return '<article class="stat-card"><div class="stat-top"><span>' + escapeHtml(stat[0]) + '</span><span class="stat-icon">' + stat[3] + '</span></div><div class="stat-value">' + stat[1] + '</div><div class="stat-foot">' + escapeHtml(stat[2]) + '</div></article>';
      }).join("") + '</div>' +
      '<div class="content-grid"><section class="panel"><div class="panel-heading"><h2>' + (role === "resident" ? "Nearby collection points" : "Collection priorities") + '</h2><button class="panel-link" data-page="' + (role === "driver" ? "routes" : "bins") + '">View all&nbsp; →</button></div>' + renderLocationRows(leadBins) + '</section>' +
      '<div><section class="panel"><div class="panel-heading"><h2>' + (role === "resident" ? "Your next step" : "Operations snapshot") + '</h2></div>' + quickPanel + '</section>' +
      '<section class="panel"><div class="panel-heading"><h2>' + (role === "resident" ? "Recent community reports" : "Latest resident reports") + '</h2><button class="panel-link" data-page="reports">View reports</button></div>' + (activityItems.length ? '<div class="activity-list">' + activityItems.map(function (report) {
        return '<div class="activity-item"><span class="activity-mark">◉</span><div class="activity-text"><strong>' + escapeHtml(report.title) + '</strong><br>' + escapeHtml(report.location) + '<span class="activity-time">' + escapeHtml(dateLabel(report.createdAt)) + '</span></div></div>';
      }).join("") + '</div>' : '<div class="empty-state">No open reports right now.</div>') + '</section></div></div>';
  }

  function renderLocationRows(bins) {
    if (!bins.length) return '<div class="empty-state">No approved collection points yet.</div>';
    return '<div class="location-list">' + bins.map(function (bin) {
      const level = priority(bin);
      const reported = hasOpenReport(bin);
      return '<div class="location-row"><span class="location-symbol">▦</span><div><div class="location-name">' + escapeHtml(bin.name) + '</div><div class="location-sub">' + escapeHtml(bin.area) + '</div></div><div class="fill-value"><strong>' + bin.fill + '%</strong><div class="progress-track"><div class="progress-bar ' + level + '" style="width:' + bin.fill + '%"></div></div></div><span class="badge ' + (reported ? "open" : level) + '">' + priorityLabel(bin) + '</span></div>';
    }).join("") + '</div>';
  }

  function renderBinsPage() {
    const canManage = currentUser.role === "county" || currentUser.role === "system";
    const isDriver = currentUser.role === "driver";
    const bins = currentUser.role === "resident" ? activeBins() : state.bins.slice();
    return '<div class="page-heading"><div><div class="eyebrow">' + (canManage ? "County operations" : isDriver ? "Your collection area" : "Kisii Town") + '</div><h1>' + (canManage ? "Bin management" : isDriver ? "Collection points" : "Nearby bins") + '</h1><p class="page-subtitle">' + (canManage ? "Review bin levels, approve new collection points and keep assignments up to date." : isDriver ? "Check current fill levels and collect the priority bins on your route." : "Browse collection points around Kisii. Levels shown are demo data and may not be live.") + '</p></div></div>' +
      (canManage ? '<section class="panel form-panel"><div class="panel-heading"><h2>Propose a collection point</h2><span class="badge pending">Requires approval</span></div><form id="bin-form"><div class="form-grid"><div class="field"><label for="bin-name">Bin or collection point name</label><input id="bin-name" name="name" required maxlength="70" placeholder="e.g. Kisii Town Hall"></div><div class="field"><label for="bin-area">Neighborhood / area</label><input id="bin-area" name="area" required maxlength="60" placeholder="e.g. Kisii CBD"></div></div><div class="form-actions"><button class="button" type="submit">+ Add for approval</button></div></form></section>' : '') +
      '<div class="toolbar"><input class="search-input" id="bin-search" placeholder="Search locations..." aria-label="Search bins"><select class="select-input" id="bin-filter" aria-label="Filter bins"><option value="all">All statuses</option><option value="approved">Approved</option>' + (canManage ? '<option value="pending">Awaiting approval</option>' : '') + '</select></div>' +
      '<div class="bin-grid" id="bin-grid">' + bins.map(function (bin) { return renderBinCard(bin); }).join("") + '</div>';
  }

  function renderBinCard(bin) {
    const canManage = currentUser.role === "county" || currentUser.role === "system";
    const canCollect = currentUser.role === "driver" && bin.status === "approved";
    const drivers = state.drivers;
    const safety = routeSafety(bin);
    const level = priority(bin);
    const reported = hasOpenReport(bin);
    return '<article class="bin-card" data-bin-card data-name="' + escapeHtml((bin.name + " " + bin.area).toLowerCase()) + '" data-status="' + escapeHtml(bin.status) + '">' +
      '<div class="bin-card-top"><div><h2 class="bin-card-title">' + escapeHtml(bin.name) + '</h2><div class="bin-card-place">' + escapeHtml(bin.area) + '</div></div><span class="badge ' + (bin.status === "pending" ? "pending" : reported ? "open" : level) + '">' + (bin.status === "pending" ? "Awaiting approval" : priorityLabel(bin)) + '</span></div>' +
      '<div class="bin-card-fill"><div class="bin-card-fill-line"><span>Estimated fill level</span><strong>' + (bin.status === "pending" ? "—" : bin.fill + "%") + '</strong></div>' + (bin.status === "pending" ? '<div class="progress-track"></div>' : '<div class="progress-track"><div class="progress-bar ' + level + '" style="width:' + bin.fill + '%"></div></div>') + '</div>' +
      '<div class="bin-meta">' + (bin.status === "approved" ? (reported ? '<span class="badge open">Open resident report</span>' : '') + '<span class="badge ' + safety + '">Route: ' + routeSafetyLabel(safety) + '</span><span class="badge">Driver: ' + escapeHtml(bin.assignedTo || "Unassigned") + '</span>' : '<span class="badge">New location proposal</span>') + '</div>' +
      ((canManage && bin.status === "pending") ? '<div class="bin-actions"><button class="button small" data-action="approve-bin" data-id="' + escapeHtml(bin.id) + '">Approve bin</button><button class="button secondary small" data-action="reject-bin" data-id="' + escapeHtml(bin.id) + '">Reject</button></div>' : canManage && bin.status === "approved" ? '<div class="bin-actions"><label class="assignment-control">Assign driver <select class="select-input" data-action="assign-driver" data-id="' + escapeHtml(bin.id) + '"><option value=""' + (!bin.assignedDriverId ? " selected" : "") + '>Unassigned</option>' + drivers.map(function (driver) { return '<option value="' + escapeHtml(driver.id) + '"' + (String(bin.assignedDriverId) === String(driver.id) ? " selected" : "") + '>' + escapeHtml(driver.name) + '</option>'; }).join("") + '</select></label></div>' : canCollect ? '<div class="bin-actions"><button class="button small" data-action="collect-bin" data-id="' + escapeHtml(bin.id) + '">Mark collected · reset to 0%</button></div>' : '') +
      '</article>';
  }

  function renderReportsPage() {
    const isResident = currentUser.role === "resident";
    const canResolve = currentUser.role === "driver" || currentUser.role === "county" || currentUser.role === "system";
    const reports = visibleReports().slice().sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
    return '<div class="page-heading"><div><div class="eyebrow">' + (isResident ? "Community" : "Service desk") + '</div><h1>' + (isResident ? "Report an issue" : "Resident reports") + '</h1><p class="page-subtitle">' + (isResident ? "Tell the collection team about overflowing bins or illegal dumping." : "Track reports from residents and update the status as issues are addressed.") + '</p></div></div>' +
      (isResident ? '<section class="panel form-panel"><div class="panel-heading"><h2>Submit a new report</h2><span class="badge">Visible to operations</span></div><form id="report-form"><div class="form-grid"><div class="field"><label for="report-title">What is the issue?</label><input id="report-title" name="title" maxlength="90" required placeholder="e.g. Bin overflowing"></div><div class="field"><label for="report-location">Location</label><select id="report-location" name="location" required><option value="">Choose a location</option>' + activeBins().map(function (bin) { return '<option value="' + escapeHtml(bin.name) + '">' + escapeHtml(bin.name) + '</option>'; }).join("") + '<option value="Other location in Kisii Town">Other location in Kisii Town</option></select></div><div class="field"><label for="report-fill-level">What best describes the bin?</label><select id="report-fill-level" name="fillLevel" required><option value="">Choose an estimated fill level</option><option value="overflow">Overflowing · 80%</option><option value="half">About half full · 50%</option><option value="low">Empty / less than half · 25% estimate (≤50%)</option></select></div><div class="field full"><label for="report-description">Additional details</label><textarea id="report-description" name="description" maxlength="500" placeholder="Add helpful details so the team can find the issue."></textarea></div></div><p class="page-subtitle" style="margin-top:12px">The selected estimate updates the chosen collection point and its pickup priority. Drivers reset it to 0% after collection.</p><div class="form-actions"><button class="button" type="submit">Submit report&nbsp; →</button></div></form></section>' : '') +
      '<section class="panel"><div class="panel-heading"><h2>' + (isResident ? "Your submitted reports" : "All submitted reports") + '</h2><span class="badge">' + reports.filter(function (report) { return report.status === "open"; }).length + ' open</span></div>' +
      (reports.length ? '<div class="report-list">' + reports.map(function (report) {
        const fillLabel = report.fillLevel && reportedFillLevels[report.fillLevel]
          ? reportedFillLevels[report.fillLevel].label + " · " + reportedFillLevels[report.fillLevel].percentage + "%"
          : "";
        return '<article class="report-card"><div class="report-top"><div><div class="report-title">' + escapeHtml(report.title) + '</div><div class="report-meta">' + escapeHtml(report.location) + ' · Submitted by ' + escapeHtml(report.reporterName) + (fillLabel ? '<br>Reported fill: ' + escapeHtml(fillLabel) : '') + '<br>' + escapeHtml(dateLabel(report.createdAt)) + '</div></div><span class="badge ' + (report.status === "resolved" ? "resolved" : "open") + '">' + (report.status === "resolved" ? "Resolved" : "Open") + '</span></div><p class="report-description">' + escapeHtml(report.description || "No additional details provided.") + '</p>' + (canResolve && report.status === "open" ? '<div class="report-actions"><button class="button small" data-action="resolve-report" data-id="' + escapeHtml(report.id) + '">Mark resolved</button></div>' : '') + '</article>';
      }).join("") + '</div>' : '<div class="empty-state"><div class="empty-icon">◉</div>No reports here yet.</div>') + '</section>';
  }

  function renderRoutesPage() {
    const bins = sortedBins();
    return '<div class="page-heading"><div><div class="eyebrow">Driver workspace</div><h1>Collection route</h1><p class="page-subtitle">Priority bins appear first. Check each simulated route condition before you set off.</p></div><span class="badge alternative">Demo route data</span></div>' +
      '<div class="notice-card amber" style="margin-bottom:15px"><div class="notice-title">Safety first</div><div class="notice-body">Road and weather conditions are simulated for this prototype, not live navigation advice. Always follow current local conditions and road-safety guidance.</div></div>' +
      (bins.length ? '<div class="route-grid">' + bins.map(function (bin, index) {
        const route = bin.route || {};
        const safety = routeSafety(bin);
        return '<article class="route-card"><div><div class="route-name"><span class="route-order">' + (index + 1) + '</span>' + escapeHtml(bin.name) + '</div><div class="route-details">' + escapeHtml(bin.area) + ' · ' + bin.fill + '% full · Assigned to ' + escapeHtml(bin.assignedTo || "Unassigned") + '</div>' + (hasOpenReport(bin) ? '<span class="badge open">Open resident report · priority pickup</span>' : '') + '</div><div class="route-conditions"><span class="badge ' + (route.traffic === "Not passable" || route.traffic === "Jam" ? "alternative" : "good") + '">Traffic: ' + escapeHtml(route.traffic || "Good") + '</span><span class="badge ' + (route.weather === "Heavy rain" ? "alternative" : "good") + '">Weather: ' + escapeHtml(route.weather || "Clear") + '</span><span class="badge ' + (route.road === "Muddy" ? "not-passable" : route.road === "Slippery" ? "alternative" : "good") + '">Road: ' + escapeHtml(route.road || "Passable") + '</span></div><div class="route-actions"><span class="badge ' + safety + '">' + routeSafetyLabel(safety) + '</span><button class="button secondary small" data-action="collect-bin" data-id="' + escapeHtml(bin.id) + '">Mark collected</button></div></article>';
      }).join("") + '</div>' : '<div class="panel empty-state">No approved bins on this route.</div>');
  }

  function renderUsersPage() {
    if (currentUser.role !== "system") return "";
    return '<div class="page-heading"><div><div class="eyebrow">System administration</div><h1>User accounts</h1><p class="page-subtitle">Manage backend accounts and their roles.</p></div></div>' +
      '<section class="panel form-panel"><div class="panel-heading"><h2>Add an account</h2><span class="badge">Server managed</span></div><form id="user-form"><div class="form-grid"><div class="field"><label for="new-name">Display name</label><input id="new-name" name="name" maxlength="150" required placeholder="Full name"></div><div class="field"><label for="new-username">Username</label><input id="new-username" name="username" maxlength="150" required placeholder="Unique username"></div><div class="field"><label for="new-password">Password</label><input id="new-password" name="password" type="password" minlength="8" required placeholder="At least 8 characters"></div><div class="field"><label for="new-role">Role</label><select id="new-role" name="role"><option value="resident">Resident</option><option value="driver">Collection Driver</option><option value="county">County Admin</option><option value="system">System Admin</option></select></div></div><div class="form-actions"><button class="button" type="submit">Create account</button></div></form></section>' +
      '<section class="panel"><div class="panel-heading"><h2>Registered accounts</h2><span class="badge">' + state.users.length + ' total</span></div><div class="table-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Account</th><th>Actions</th></tr></thead><tbody>' + state.users.map(function (user) {
        return '<tr><td class="table-primary">' + escapeHtml(user.name) + '</td><td>' + escapeHtml(user.username) + '</td><td>' + escapeHtml(roleNames[user.role]) + '</td><td><span class="badge good">Active</span></td><td><div class="user-actions"><button class="button secondary small" data-action="toggle-password-form" data-id="' + escapeHtml(user.id) + '" aria-expanded="false">Change password</button>' + (user.id !== currentUser.id ? '<button class="button secondary small" data-action="delete-user" data-id="' + escapeHtml(user.id) + '">Remove</button>' : '<span class="table-secondary">Current account</span>') + '</div><form class="password-form" data-password-form="' + escapeHtml(user.id) + '" hidden><label class="sr-only" for="password-' + escapeHtml(user.id) + '">New password for ' + escapeHtml(user.username) + '</label><input id="password-' + escapeHtml(user.id) + '" name="password" type="password" minlength="8" autocomplete="new-password" required placeholder="At least 8 characters"><button class="button small" type="submit">Save password</button></form></td></tr>';
      }).join("") + '</tbody></table></div></section>';
  }

  function renderSettingsPage() {
    if (currentUser.role !== "system") return "";
    return '<div class="page-heading"><div><div class="eyebrow">System administration</div><h1>System settings</h1><p class="page-subtitle">Backend accounts and records are managed by Django.</p></div></div>' +
      '<section class="panel"><div class="panel-heading"><h2>Backend administration</h2></div><div class="notice-card"><div class="notice-title">Persistent server data</div><div class="notice-body">Accounts, collection points and reports are stored by the Django backend. Traffic and weather remain simulated. Django Admin is available to Django staff and superusers.</div><div class="form-actions"><a class="button" href="/admin/">Open Django Admin</a></div></div></section>';
  }

  function bindPageEvents() {
    app.querySelectorAll("[data-page]").forEach(function (button) {
      button.addEventListener("click", function () {
        currentPage = button.dataset.page;
        render();
      });
    });
    app.querySelectorAll("[data-action]").forEach(function (button) {
      const eventName = button.tagName === "SELECT" ? "change" : "click";
      button.addEventListener(eventName, function (event) {
        handleAction(event).catch(handleRequestError);
      });
    });
    const binForm = document.getElementById("bin-form");
    if (binForm) binForm.addEventListener("submit", function (event) {
      handleAddBin(event).catch(handleRequestError);
    });
    const reportForm = document.getElementById("report-form");
    if (reportForm) reportForm.addEventListener("submit", function (event) {
      handleAddReport(event).catch(handleRequestError);
    });
    const userForm = document.getElementById("user-form");
    if (userForm) userForm.addEventListener("submit", function (event) {
      handleAddUser(event).catch(handleRequestError);
    });
    app.querySelectorAll("[data-password-form]").forEach(function (form) {
      form.addEventListener("submit", function (event) {
        handleChangeUserPassword(event).catch(handleRequestError);
      });
    });
    const search = document.getElementById("bin-search");
    const filter = document.getElementById("bin-filter");
    if (search) search.addEventListener("input", filterBins);
    if (filter) filter.addEventListener("change", filterBins);
  }

  function filterBins() {
    const query = (document.getElementById("bin-search").value || "").trim().toLowerCase();
    const status = document.getElementById("bin-filter").value;
    app.querySelectorAll("[data-bin-card]").forEach(function (card) {
      const matchesQuery = card.dataset.name.indexOf(query) !== -1;
      const matchesStatus = status === "all" || card.dataset.status === status;
      card.hidden = !matchesQuery || !matchesStatus;
    });
  }

  async function handleAddBin(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const area = String(form.get("area") || "").trim();
    if (!name || !area) return;
    await apiRequest("/api/collection-points/", {
      method: "POST",
      body: { name: name, area: area }
    });
    currentPage = "bins";
    await reloadAndRender("Bin proposal added for county approval.");
  }

  async function handleAddReport(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    const location = String(form.get("location") || "").trim();
    const fillLevel = String(form.get("fillLevel") || "");
    const description = String(form.get("description") || "").trim();
    const level = reportedFillLevels[fillLevel];
    if (!title || !location || !level) {
      showToast("Choose an issue, location and estimated bin fill level.", true);
      return;
    }
    const bin = state.bins.find(function (item) {
      return item.status === "approved" && item.name === location;
    });
    await apiRequest("/api/reports/", {
      method: "POST",
      body: {
        title: title,
        location: location,
        description: description,
        reported_fill_percentage: level.percentage,
        collection_point: bin ? bin.id : null
      }
    });
    await reloadAndRender("Your report has been sent to the collection team.");
  }

  async function handleAddUser(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const username = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");
    const role = String(form.get("role") || "");
    if (!name || !username || password.length < 8 || !roleNames[role]) {
      showToast("Enter a name, username, valid role and password of at least 8 characters.", true);
      return;
    }
    await apiRequest("/api/users/", {
      method: "POST",
      body: { name: name, username: username, password: password, role: role }
    });
    await reloadAndRender("Account created for " + username + ".");
  }

  async function handleChangeUserPassword(event) {
    event.preventDefault();
    if (currentUser.role !== "system") return;
    const userId = event.currentTarget.dataset.passwordForm;
    const password = String(new FormData(event.currentTarget).get("password") || "");
    if (password.length < 8) {
      showToast("Passwords must be at least 8 characters long.", true);
      return;
    }
    const user = state.users.find(function (item) { return String(item.id) === userId; });
    if (!user) {
      showToast("That account could not be found.", true);
      return;
    }
    await apiRequest("/api/users/" + encodeURIComponent(userId) + "/password/", {
      method: "POST",
      body: { password: password }
    });
    await reloadAndRender("Password updated for " + user.username + ".");
  }

  async function handleAction(event) {
    const action = event.currentTarget.dataset.action;
    const id = event.currentTarget.dataset.id;
    if (action === "logout") {
      const result = await apiRequest("/api/auth/logout/", { method: "POST" });
      csrfToken = result.csrfToken;
      currentUser = null;
      state = { bins: [], reports: [], users: [], drivers: [] };
      render();
      return;
    }
    if (action === "collect-bin") {
      if (currentUser.role !== "driver") return;
      const bin = state.bins.find(function (item) { return String(item.id) === id && item.status === "approved"; });
      if (!bin) return;
      const result = await apiRequest("/api/collection-points/" + encodeURIComponent(id) + "/collect/", {
        method: "POST"
      });
      await reloadAndRender(
        bin.name + " marked collected. Fill level reset to 0%. " +
        result.resolved_reports + " matching report(s) resolved."
      );
      return;
    }
    if (action === "assign-driver") {
      if (currentUser.role !== "county" && currentUser.role !== "system") return;
      const bin = state.bins.find(function (item) { return String(item.id) === id && item.status === "approved"; });
      if (!bin) return;
      const driverId = event.currentTarget.value ? Number(event.currentTarget.value) : null;
      const driverName = driverId
        ? event.currentTarget.options[event.currentTarget.selectedIndex].text
        : "";
      await apiRequest("/api/collection-points/" + encodeURIComponent(id) + "/assign/", {
        method: "PATCH",
        body: { assigned_driver: driverId }
      });
      await reloadAndRender(
        bin.name + (driverId ? " assigned to " + driverName + "." : " is now unassigned.")
      );
      return;
    }
    if (action === "approve-bin" || action === "reject-bin") {
      if (currentUser.role !== "county" && currentUser.role !== "system") return;
      const bin = state.bins.find(function (item) { return String(item.id) === id && item.status === "pending"; });
      if (!bin) return;
      if (action === "approve-bin") {
        await apiRequest("/api/collection-points/" + encodeURIComponent(id) + "/approve/", {
          method: "POST"
        });
        await reloadAndRender("Collection point approved and added to the active list.");
      } else {
        await apiRequest("/api/collection-points/" + encodeURIComponent(id) + "/", {
          method: "DELETE"
        });
        await reloadAndRender("Bin proposal rejected.");
      }
      return;
    }
    if (action === "resolve-report") {
      if (!["driver", "county", "system"].includes(currentUser.role)) return;
      const report = state.reports.find(function (item) { return String(item.id) === id && item.status === "open"; });
      if (!report) return;
      await apiRequest("/api/reports/" + encodeURIComponent(id) + "/resolve/", {
        method: "POST"
      });
      await reloadAndRender("Report marked as resolved.");
      return;
    }
    if (action === "delete-user") {
      if (currentUser.role !== "system") return;
      const user = state.users.find(function (item) { return String(item.id) === id; });
      if (!user || user.id === currentUser.id) return;
      if (!window.confirm("Remove the account for " + user.name + "?")) return;
      await apiRequest("/api/users/" + encodeURIComponent(id) + "/", {
        method: "DELETE"
      });
      await reloadAndRender("Account removed.");
      return;
    }
    if (action === "toggle-password-form") {
      if (currentUser.role !== "system") return;
      const form = Array.from(app.querySelectorAll("[data-password-form]")).find(function (item) {
        return item.dataset.passwordForm === id;
      });
      if (!form) return;
      form.hidden = !form.hidden;
      event.currentTarget.setAttribute("aria-expanded", String(!form.hidden));
      if (!form.hidden) form.querySelector("input").focus();
      return;
    }
  }

  async function initialize() {
    try {
      const csrf = await apiRequest("/api/auth/csrf/");
      csrfToken = csrf.csrfToken;
      try {
        const session = await apiRequest("/api/auth/me/");
        if (!session.authenticated) {
          currentUser = null;
          render();
          return;
        }
        currentUser = normalizeUser(session);
      } catch (error) {
        if (error.status !== 401 && error.status !== 403) throw error;
        currentUser = null;
        render();
        return;
      }
      await loadRemoteState();
      render();
    } catch (error) {
      renderLogin("Could not initialize the app: " + error.message);
    }
  }

  initialize();
})();
