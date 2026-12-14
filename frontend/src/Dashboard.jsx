
import { useEffect, useState } from "react";
import LiveTracking from "./LiveTracking";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

function Dashboard({ onLogout }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [activePage, setActivePage] = useState("Overview");

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const token = localStorage.getItem("token");

        if (!token) {
          onLogout();
          return;
        }

        const response = await fetch(
          `${API_BASE_URL}/admin/users`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        const data = await response.json();

        if (response.status === 401) {
          onLogout();
          return;
        }

        if (!response.ok) {
          throw new Error(data.message || "Failed to load users");
        }

        setUsers(data.users || []);
      } catch (error) {
        setMessage(error.message || "Something went wrong");
      } finally {
        setLoading(false);
      }
    };

    fetchUsers();
  }, [onLogout]);

  const totalAdmins = users.filter(
    (user) => user.role === "admin"
  ).length;

  const totalRegularUsers = users.filter(
    (user) => user.role === "user"
  ).length;

  const filteredUsers = users.filter((user) => {
    const matchesSearch =
      user.fullName?.toLowerCase().includes(search.toLowerCase()) ||
      user.email?.toLowerCase().includes(search.toLowerCase());

    const matchesRole =
      roleFilter === "all" || user.role === roleFilter;

    return matchesSearch && matchesRole;
  });

  const pageTitles = {
    Overview: "Dashboard Overview",
    Users: "User Management",
    "Live Tracking": "Live Location Tracking",
  };

  return (
    <div className="royal-dashboard">

      {/* SIDEBAR */}
      <aside className="royal-sidebar">
        <div className="brand">
          <div className="brand-icon">R</div>
          <div>
            <h2>ROYAL</h2>
            <span>ADMINISTRATION</span>
          </div>
        </div>

        <div className="sidebar-label">MAIN MENU</div>

        <button
          className={`nav-link ${activePage === "Overview" ? "active" : ""}`}
          onClick={() => setActivePage("Overview")}
        >
          <span>◈</span> Overview
        </button>

        <button
          className={`nav-link ${activePage === "Users" ? "active" : ""}`}
          onClick={() => setActivePage("Users")}
        >
          <span>♙</span> User Management
        </button>

        <button
          className={`nav-link ${activePage === "Live Tracking" ? "active" : ""}`}
          onClick={() => setActivePage("Live Tracking")}
        >
          <span>📍</span> Live Tracking
        </button>

        <div className="sidebar-bottom">
          <div className="admin-profile">
            <div className="profile-avatar">A</div>
            <div>
              <strong>Administrator</strong>
              <span>Super Admin</span>
            </div>
          </div>

          <button className="sidebar-logout" onClick={onLogout}>
            ↪ Logout
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="royal-main">

        {/* TOP BAR */}
        <header className="royal-topbar">
          <div>
            <span className="topbar-label">
              ADMINISTRATION / {activePage.toUpperCase()}
            </span>
            <h1>{pageTitles[activePage]}</h1>
          </div>

          <div className="topbar-right">
            <span className="online-indicator"></span>
            <span>System Online</span>
          </div>
        </header>

        {/* OVERVIEW PAGE */}
        {activePage === "Overview" && (
          <>
            <section className="welcome-banner">
              <div>
                <span className="welcome-tag">ROYAL ADMIN PANEL</span>
                <h2>Welcome Back, Administrator</h2>
                <p>Manage your users and monitor your platform.</p>
              </div>
              <div className="welcome-emblem">R</div>
            </section>

            <section className="stats-grid">
              <div className="stat-card">
                <div className="stat-icon navy-icon">♙</div>
                <span>Total Users</span>
                <h2>{loading ? "..." : users.length}</h2>
                <p>Registered accounts</p>
              </div>

              <div className="stat-card">
                <div className="stat-icon gold-icon">♛</div>
                <span>Administrators</span>
                <h2>{loading ? "..." : totalAdmins}</h2>
                <p>Admin accounts</p>
              </div>

              <div className="stat-card">
                <div className="stat-icon blue-icon">♧</div>
                <span>Regular Users</span>
                <h2>{loading ? "..." : totalRegularUsers}</h2>
                <p>Standard accounts</p>
              </div>
            </section>
          </>
        )}

        {/* USER MANAGEMENT PAGE */}
        {activePage === "Users" && (
          <section className="management-section">
            <div className="section-heading">
              <div>
                <span className="section-kicker">ACCOUNT DIRECTORY</span>
                <h2>All Users</h2>
                <p>Manage and view registered platform accounts.</p>
              </div>

              <span className="user-count">
                {users.length} ACCOUNTS
              </span>
            </div>

            <div className="table-toolbar">
              <div className="search-box">
                <span>⌕</span>
                <input
                  type="text"
                  placeholder="Search by name or email..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
              >
                <option value="all">All Roles</option>
                <option value="admin">Administrators</option>
                <option value="user">Regular Users</option>
              </select>
            </div>

            {loading && (
              <div className="dashboard-message">
                Loading user records...
              </div>
            )}

            {message && (
              <div className="dashboard-error">
                {message}
              </div>
            )}

            {!loading && !message && (
              <div className="users-table-wrapper">
                <table className="users-table">
                  <thead>
                    <tr>
                      <th>USER</th>
                      <th>EMAIL ADDRESS</th>
                      <th>ACCOUNT ROLE</th>
                      <th>STATUS</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredUsers.map((user) => (
                      <tr key={user._id}>
                        <td>
                          <div className="table-user">
                            <div className="table-avatar">
                              {user.fullName?.charAt(0).toUpperCase() || "U"}
                            </div>
                            <strong>{user.fullName}</strong>
                          </div>
                        </td>

                        <td className="email-cell">{user.email}</td>

                        <td>
                          <span
                            className={`role-badge ${
                              user.role === "admin"
                                ? "admin-badge"
                                : "user-badge"
                            }`}
                          >
                            {user.role}
                          </span>
                        </td>

                        <td>
                          <span className="status-badge">
                            <span></span> Active
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {filteredUsers.length === 0 && (
                  <div className="empty-state">
                    No matching users found.
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* LIVE TRACKING PAGE */}
        {activePage === "Live Tracking" && (
          <LiveTracking />
        )}

        <footer className="royal-footer">
          <span>ROYAL ADMIN PANEL</span>
          <span>Secure Administration Dashboard</span>
        </footer>

      </main>
    </div>
  );
}

export default Dashboard;
