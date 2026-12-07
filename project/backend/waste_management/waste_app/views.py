import json

from django.contrib.auth import (
    authenticate,
    get_user_model,
    login as auth_login,
    logout as auth_logout,
    update_session_auth_hash,
)
from django.db import transaction
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404, render
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import CollectionPoint, ResidentReport, UserProfile
from .permissions import IsCountyOrSystemAdmin, IsDriverOrAdmin, IsSystemAdmin
from .serializers import (
    AssignDriverSerializer,
    CollectionPointSerializer,
    DriverSerializer,
    ResidentReportSerializer,
    UserCreateSerializer,
    UserPasswordSerializer,
    UserSerializer,
)

User = get_user_model()


def home(request):
    return render(request, "waste_app/index.html")


@require_GET
@ensure_csrf_cookie
def csrf_token_view(request):
    return JsonResponse({"csrfToken": get_token(request)})


@require_POST
@csrf_protect
@ensure_csrf_cookie
def login_view(request):
    if request.content_type != "application/json":
        return JsonResponse(
            {"detail": "Content-Type must be application/json."},
            status=415,
        )

    try:
        data = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"detail": "Request body must be valid JSON."}, status=400)

    if not isinstance(data, dict):
        return JsonResponse({"detail": "Request body must be a JSON object."}, status=400)

    username = data.get("username")
    password = data.get("password")
    if (
        not isinstance(username, str)
        or not username.strip()
        or not isinstance(password, str)
        or not password
    ):
        return JsonResponse(
            {"detail": "Both username and password are required."},
            status=400,
        )

    user = authenticate(
        request,
        username=username.strip(),
        password=password,
    )
    if user is None:
        return JsonResponse({"detail": "Invalid username or password."}, status=401)

    auth_login(request, user)
    return JsonResponse(
        {
            "user": {
                "id": user.pk,
                "username": user.get_username(),
                "name": user.get_full_name() or user.get_username(),
                "role": (
                    UserProfile.Role.SYSTEM if user.is_superuser else user.profile.role
                ),
            },
            "csrfToken": get_token(request),
        }
    )


@require_POST
@csrf_protect
@ensure_csrf_cookie
def logout_view(request):
    if not request.user.is_authenticated:
        return JsonResponse({"detail": "Authentication required."}, status=401)

    auth_logout(request)
    return JsonResponse({"detail": "Logged out.", "csrfToken": get_token(request)})


@require_GET
def current_user_view(request):
    if not request.user.is_authenticated:
        return JsonResponse({"authenticated": False})

    user = request.user
    return JsonResponse(
        {
            "authenticated": True,
            "id": user.pk,
            "username": user.get_username(),
            "name": user.get_full_name() or user.get_username(),
            "role": (
                UserProfile.Role.SYSTEM if user.is_superuser else user.profile.role
            ),
        }
    )


class CollectionPointListCreateView(generics.ListCreateAPIView):
    serializer_class = CollectionPointSerializer
    permission_classes = [IsCountyOrSystemAdmin]

    def get_permissions(self):
        if self.request.method == "GET":
            return []
        return super().get_permissions()

    def get_queryset(self):
        points = CollectionPoint.objects.select_related("assigned_driver").order_by(
            "name"
        )
        if self.request.user.is_authenticated and (
            self.request.user.is_superuser
            or self.request.user.profile.role
            in (UserProfile.Role.COUNTY, UserProfile.Role.SYSTEM)
        ):
            return points
        return points.filter(status=CollectionPoint.Status.APPROVED)


class DriverListView(generics.ListAPIView):
    serializer_class = DriverSerializer
    permission_classes = [IsCountyOrSystemAdmin]
    queryset = User.objects.filter(
        is_active=True,
        profile__role=UserProfile.Role.DRIVER,
    ).order_by("username")


class CollectionPointApproveView(APIView):
    permission_classes = [IsCountyOrSystemAdmin]

    def post(self, request, pk):
        point = get_object_or_404(
            CollectionPoint,
            pk=pk,
            status=CollectionPoint.Status.PENDING,
        )
        point.status = CollectionPoint.Status.APPROVED
        point.fill_percentage = 0
        point.save(update_fields=("status", "fill_percentage"))
        return Response(CollectionPointSerializer(point).data)


class CollectionPointRejectView(APIView):
    permission_classes = [IsCountyOrSystemAdmin]

    def delete(self, request, pk):
        point = get_object_or_404(
            CollectionPoint,
            pk=pk,
            status=CollectionPoint.Status.PENDING,
        )
        point.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CollectionPointAssignView(APIView):
    permission_classes = [IsCountyOrSystemAdmin]

    def patch(self, request, pk):
        point = get_object_or_404(
            CollectionPoint,
            pk=pk,
            status=CollectionPoint.Status.APPROVED,
        )
        serializer = AssignDriverSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        point.assigned_driver = serializer.validated_data["assigned_driver"]
        point.save(update_fields=("assigned_driver",))
        return Response(CollectionPointSerializer(point).data)


class CollectionPointCollectView(APIView):
    permission_classes = [IsDriverOrAdmin]

    @transaction.atomic
    def post(self, request, pk):
        point = get_object_or_404(
            CollectionPoint.objects.select_for_update(),
            pk=pk,
            status=CollectionPoint.Status.APPROVED,
        )
        point.fill_percentage = 0
        point.save(update_fields=("fill_percentage",))
        resolved_count = ResidentReport.objects.filter(
            collection_point=point,
            status=ResidentReport.Status.OPEN,
        ).update(status=ResidentReport.Status.RESOLVED)
        return Response(
            {
                "point": CollectionPointSerializer(point).data,
                "resolved_reports": resolved_count,
            }
        )


class ResidentReportListCreateView(generics.ListCreateAPIView):
    serializer_class = ResidentReportSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        reports = ResidentReport.objects.select_related(
            "reporter", "collection_point"
        ).order_by("-created_at")
        if (
            self.request.user.is_superuser
            or self.request.user.profile.role != UserProfile.Role.RESIDENT
        ):
            return reports
        return reports.filter(reporter=self.request.user)

    def perform_create(self, serializer):
        serializer.save(reporter=self.request.user)


class ResidentReportResolveView(APIView):
    permission_classes = [IsDriverOrAdmin]

    def post(self, request, pk):
        report = get_object_or_404(
            ResidentReport,
            pk=pk,
            status=ResidentReport.Status.OPEN,
        )
        report.status = ResidentReport.Status.RESOLVED
        report.save(update_fields=("status",))
        return Response(ResidentReportSerializer(report).data)


class UserListCreateView(generics.ListCreateAPIView):
    permission_classes = [IsSystemAdmin]

    def get_queryset(self):
        return User.objects.filter(is_active=True).select_related("profile").order_by(
            "username"
        )

    def get_serializer_class(self):
        if self.request.method == "POST":
            return UserCreateSerializer
        return UserSerializer


class UserPasswordView(APIView):
    permission_classes = [IsSystemAdmin]

    def post(self, request, pk):
        user = get_object_or_404(User, pk=pk, is_active=True)
        serializer = UserPasswordSerializer(
            data=request.data,
            context={"user": user},
        )
        serializer.is_valid(raise_exception=True)
        user.set_password(serializer.validated_data["password"])
        user.save(update_fields=("password",))
        if user.pk == request.user.pk:
            update_session_auth_hash(request, user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserDeactivateView(APIView):
    permission_classes = [IsSystemAdmin]

    def delete(self, request, pk):
        user = get_object_or_404(User, pk=pk, is_active=True)
        if user.pk == request.user.pk:
            return Response(
                {"detail": "You cannot remove your own account."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if user.is_superuser:
            return Response(
                {"detail": "Superuser accounts cannot be removed through this API."},
                status=status.HTTP_403_FORBIDDEN,
            )
        CollectionPoint.objects.filter(assigned_driver=user).update(
            assigned_driver=None
        )
        user.is_active = False
        user.save(update_fields=("is_active",))
        return Response(status=status.HTTP_204_NO_CONTENT)