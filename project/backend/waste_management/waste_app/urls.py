from django.urls import path
from . import views

urlpatterns = [
    path("", views.home, name="home"),
    path("api/auth/csrf/", views.csrf_token_view, name="csrf-token"),
    path("api/auth/login/", views.login_view, name="login"),
    path("api/auth/logout/", views.logout_view, name="logout"),
    path(
        "api/auth/me/",
        views.current_user_view,
        name="current-user",
    ),
    path(
        "api/collection-points/",
        views.CollectionPointListCreateView.as_view(),
        name="collection-point-list",
    ),
    path(
        "api/collection-points/<int:pk>/approve/",
        views.CollectionPointApproveView.as_view(),
        name="collection-point-approve",
    ),
    path(
        "api/collection-points/<int:pk>/assign/",
        views.CollectionPointAssignView.as_view(),
        name="collection-point-assign",
    ),
    path(
        "api/collection-points/<int:pk>/collect/",
        views.CollectionPointCollectView.as_view(),
        name="collection-point-collect",
    ),
    path(
        "api/collection-points/<int:pk>/",
        views.CollectionPointRejectView.as_view(),
        name="collection-point-reject",
    ),
    path("api/drivers/", views.DriverListView.as_view(), name="driver-list"),
    path(
        "api/reports/",
        views.ResidentReportListCreateView.as_view(),
        name="resident-report-list-create",
    ),
    path(
        "api/reports/<int:pk>/resolve/",
        views.ResidentReportResolveView.as_view(),
        name="resident-report-resolve",
    ),
    path("api/users/", views.UserListCreateView.as_view(), name="user-list-create"),
    path(
        "api/users/<int:pk>/password/",
        views.UserPasswordView.as_view(),
        name="user-password",
    ),
    path(
        "api/users/<int:pk>/",
        views.UserDeactivateView.as_view(),
        name="user-deactivate",
    ),
]