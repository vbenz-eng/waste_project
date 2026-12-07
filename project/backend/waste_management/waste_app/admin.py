from django.contrib import admin
from django.contrib.auth import get_user_model

from .models import CollectionPoint, ResidentReport, UserProfile


@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "role")
    list_filter = ("role",)
    search_fields = ("user__username", "user__email")


@admin.register(CollectionPoint)
class CollectionPointAdmin(admin.ModelAdmin):
    list_display = ("name", "area", "fill_percentage", "status", "assigned_driver")
    list_filter = ("status", "area")
    search_fields = ("name", "area")

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == "assigned_driver":
            kwargs["queryset"] = get_user_model().objects.filter(
                profile__role=UserProfile.Role.DRIVER
            )
        return super().formfield_for_foreignkey(db_field, request, **kwargs)


@admin.register(ResidentReport)
class ResidentReportAdmin(admin.ModelAdmin):
    list_display = ("title", "location", "status", "reporter", "created_at")
    list_filter = ("status", "created_at")
    search_fields = ("title", "location", "description")
