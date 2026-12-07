from rest_framework.permissions import BasePermission

from .models import UserProfile


class HasRole(BasePermission):
    allowed_roles = ()

    def has_permission(self, request, view):
        user = request.user
        if not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        return (
            hasattr(user, "profile")
            and user.profile.role in self.allowed_roles
        )


class IsCountyOrSystemAdmin(HasRole):
    allowed_roles = (UserProfile.Role.COUNTY, UserProfile.Role.SYSTEM)


class IsDriverOrAdmin(HasRole):
    allowed_roles = (
        UserProfile.Role.DRIVER,
        UserProfile.Role.COUNTY,
        UserProfile.Role.SYSTEM,
    )


class IsSystemAdmin(HasRole):
    allowed_roles = (UserProfile.Role.SYSTEM,)
